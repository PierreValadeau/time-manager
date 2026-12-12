import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach, type Mock } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import app from '../../../src/app';
import prisma from '../../../src/lib/prisma';
import { verifyAccessToken } from '../../../src/lib/jwt';

// The real app over HTTP; the database and Microsoft's token endpoint are mocked
vi.mock('../../../src/lib/prisma', () => {
  const db = {
    user: { findUnique: vi.fn(), updateMany: vi.fn() },
    refreshToken: { create: vi.fn() },
  };
  return { default: db };
});

const findUniqueMock = prisma.user.findUnique as unknown as Mock;
const updateUsersMock = prisma.user.updateMany as unknown as Mock;

const FRONTEND = 'http://localhost:5173';
const CLIENT_ID = 'client-id';
const TID = '11111111-2222-3333-4444-555555555555';
const dbUser = {
  id: '001', firstName: 'Test', lastName: 'Testy', email: 'jean.dupont@epitech.eu',
  phoneNumber: null, role: 'employee',
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  memberships: [], deletedAt: null, microsoftId: null,
};

let server: Server;
let baseUrl: string;
const realFetch = globalThis.fetch;
// What Microsoft's token endpoint answers, given the nonce sent at the start
let tokenEndpoint: (nonce: string) => Response;
let tokenRequests: URLSearchParams[];

const idToken = (claims: Record<string, unknown>) =>
  ['{"alg":"none"}', JSON.stringify(claims), ''].map(p => Buffer.from(p).toString('base64url')).join('.');

const validIdToken = (nonce: string) =>
  idToken({
    aud: CLIENT_ID, iss: `https://login.microsoftonline.com/${TID}/v2.0`, tid: TID,
    exp: Math.floor(Date.now() / 1000) + 3600, nonce, sub: 'ms-sub-123',
    preferred_username: 'Jean.Dupont@epitech.eu',
  });

beforeAll(() => {
  server = app.listen(0);
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.close();
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('JWT_SECRET', 'test-secret-that-is-at-least-32-characters');
  vi.stubEnv('FRONTEND_URL', `${FRONTEND}/`);
  vi.stubEnv('MICROSOFT_CLIENT_ID', CLIENT_ID);
  vi.stubEnv('MICROSOFT_CLIENT_SECRET', 'client-secret');
  vi.stubEnv('MICROSOFT_TENANT_ID', 'common');
  vi.stubEnv('MICROSOFT_REDIRECT_URI', 'http://localhost:3000/api/v1/auth/microsoft/callback');

  findUniqueMock.mockImplementation(async ({ where }: { where: Record<string, string> }) =>
    'email' in where && where.email === dbUser.email ? dbUser : null
  );
  updateUsersMock.mockResolvedValue({ count: 1 });

  tokenRequests = [];
  tokenEndpoint = nonce => Response.json({ id_token: validIdToken(nonce) });
  // Only Microsoft is faked: the test's own requests to the app go through
  vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
    if (String(input).startsWith('https://login.microsoftonline.com/')) {
      const body = new URLSearchParams(init?.body as URLSearchParams);
      tokenRequests.push(body);
      return tokenEndpoint(nonceOf(body.get('code_verifier')!));
    }
    return realFetch(input, init);
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

// nonce of each started attempt, by PKCE verifier, read back from the login cookie
const nonces = new Map<string, string>();
const nonceOf = (verifier: string) => nonces.get(verifier) ?? 'unknown';

const get = (path: string, cookie?: string) =>
  fetch(`${baseUrl}/api/v1/auth${path}`, { redirect: 'manual', headers: cookie ? { cookie } : {} });

const loginCookie = (res: Response) => res.headers.getSetCookie().find(c => c.startsWith('ms_login='));
const findCookie = (res: Response, name: string) => res.headers.getSetCookie().find(c => c.startsWith(`${name}=`));

// GET /auth/microsoft, then the values the callback needs
async function start() {
  const res = await get('/microsoft');
  const cookie = loginCookie(res)!.split(';')[0];
  const [state, nonce, verifier] = decodeURIComponent(cookie.slice('ms_login='.length)).split('.');
  nonces.set(verifier, nonce);
  return { res, cookie, state };
}

const callback = (query: string, cookie?: string) => get(`/microsoft/callback?${query}`, cookie);

describe('GET /api/v1/auth/microsoft', () => {
  it('redirects to Microsoft with the state stored in the login cookie', async () => {
    const { res, state } = await start();
    expect(res.status).toBe(302);

    const location = new URL(res.headers.get('location')!);
    expect(location.origin).toBe('https://login.microsoftonline.com');
    expect(location.searchParams.get('state')).toBe(state);
    expect(location.searchParams.get('client_id')).toBe(CLIENT_ID);
  });

  it('sets a short-lived, httpOnly, SameSite=Lax login cookie scoped to the Microsoft routes', async () => {
    const { res } = await start();
    const cookie = loginCookie(res);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/Secure/);
    // Strict would not be sent back on the redirect coming from Microsoft
    expect(cookie).toMatch(/SameSite=Lax/);
    expect(cookie).toMatch(/Max-Age=600/);
    expect(cookie).toMatch(/Path=\/api\/v1\/auth\/microsoft/);
  });

  it('sends the user back to the login page when Microsoft is not configured', async () => {
    vi.stubEnv('MICROSOFT_CLIENT_SECRET', '');
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await get('/microsoft');

    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(`${FRONTEND}/connexion?erreur=microsoft`);
    expect(loginCookie(res)).toBeUndefined();
    errorSpy.mockRestore();
  });
});

describe('GET /api/v1/auth/microsoft/callback: success', () => {
  it('links the account, sets the session cookies and redirects to the frontend', async () => {
    const { cookie, state } = await start();
    const res = await callback(`code=the-code&state=${state}`, cookie);

    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(`${FRONTEND}/`);
    expect(updateUsersMock).toHaveBeenCalledWith({
      where: { id: '001', microsoftId: null, deletedAt: null },
      data: { microsoftId: 'ms-sub-123' },
    });

    const access = findCookie(res, 'access_token')!;
    expect(verifyAccessToken(decodeURIComponent(access.split(';')[0].slice('access_token='.length)))).toEqual({
      id: '001', role: 'employee',
    });
    expect(access).toMatch(/SameSite=Strict/);
    expect(findCookie(res, 'refresh_token')).toMatch(/Path=\/api\/v1\/auth/);
  });

  it('exchanges the code with the verifier of this attempt', async () => {
    const { cookie, state } = await start();
    await callback(`code=the-code&state=${state}`, cookie);

    expect(tokenRequests).toHaveLength(1);
    expect(tokenRequests[0].get('code')).toBe('the-code');
    expect(nonces.has(tokenRequests[0].get('code_verifier')!)).toBe(true);
  });

  it('clears the login cookie, so the callback cannot be replayed', async () => {
    const { cookie, state } = await start();
    const res = await callback(`code=the-code&state=${state}`, cookie);
    expect(loginCookie(res)).toMatch(/Expires=Thu, 01 Jan 1970/);
  });
});

describe('GET /api/v1/auth/microsoft/callback: failures', () => {
  const expectLoginPage = (res: Response, error: string) => {
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(`${FRONTEND}/connexion?erreur=${error}`);
    expect(findCookie(res, 'access_token')).toBeUndefined();
  };

  it('redirects with microsoft_compte_inconnu when no account has this email', async () => {
    findUniqueMock.mockResolvedValue(null);
    const { cookie, state } = await start();
    expectLoginPage(await callback(`code=c&state=${state}`, cookie), 'microsoft_compte_inconnu');
  });

  it('refuses a callback without the login cookie, before calling Microsoft', async () => {
    const { state } = await start();
    expectLoginPage(await callback(`code=c&state=${state}`), 'microsoft');
    expect(tokenRequests).toHaveLength(0);
  });

  it('refuses a state that does not match the cookie (CSRF)', async () => {
    const { cookie } = await start();
    expectLoginPage(await callback('code=c&state=forged', cookie), 'microsoft');
    expect(tokenRequests).toHaveLength(0);
  });

  it('refuses a malformed login cookie', async () => {
    expectLoginPage(await callback('code=c&state=a', 'ms_login=a.b'), 'microsoft');
  });

  it('redirects with microsoft_annule when the user cancels on Microsoft', async () => {
    const { cookie, state } = await start();
    expectLoginPage(await callback(`error=access_denied&state=${state}`, cookie), 'microsoft_annule');
  });

  it('refuses a callback without a code', async () => {
    const { cookie, state } = await start();
    expectLoginPage(await callback(`state=${state}`, cookie), 'microsoft');
  });

  it('refuses an id token issued for another login attempt (nonce)', async () => {
    tokenEndpoint = () => Response.json({ id_token: validIdToken('other-nonce') });
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { cookie, state } = await start();

    expectLoginPage(await callback(`code=c&state=${state}`, cookie), 'microsoft');
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it('redirects with microsoft when Microsoft refuses the code', async () => {
    tokenEndpoint = () => Response.json({ error: 'invalid_grant' }, { status: 400 });
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { cookie, state } = await start();

    expectLoginPage(await callback(`code=c&state=${state}`, cookie), 'microsoft');
    expect(String(errorSpy.mock.lastCall)).toMatch(/invalid_grant/);
    errorSpy.mockRestore();
  });

  it('redirects with microsoft on an unexpected error, the cause stays in the server log', async () => {
    findUniqueMock.mockRejectedValue(new Error('connection lost'));
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { cookie, state } = await start();

    const res = await callback(`code=c&state=${state}`, cookie);
    expectLoginPage(res, 'microsoft');
    expect(await res.text()).not.toMatch(/connection lost/);
    expect(String(errorSpy.mock.lastCall)).toMatch(/connection lost/);
    errorSpy.mockRestore();
  });
});
