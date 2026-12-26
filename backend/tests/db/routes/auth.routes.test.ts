import { describe, it, expect, beforeEach, vi } from 'vitest';
import prisma from '../../../src/lib/prisma';
import { exchangeCode } from '../../../src/lib/microsoft';
import { sendResetLink } from '../../../src/services/mail.service';
import { api, createAccount, PASSWORD, useServer, type Account } from './harness';

// External services only: no SMTP, and Microsoft's token endpoint is replaced by its result
vi.mock('../../../src/services/mail.service', () => ({ sendSetupLink: vi.fn(), sendResetLink: vi.fn() }));
vi.mock('../../../src/lib/microsoft', async importOriginal => ({
  ...(await importOriginal<typeof import('../../../src/lib/microsoft')>()),
  exchangeCode: vi.fn(),
}));

useServer();

let camille: Account;
beforeEach(async () => {
  vi.clearAllMocks();
  camille = await createAccount('employee', 'Camille', { password: true });
});

// "name=value" pairs of the Set-Cookie headers, ready for a Cookie header
const cookiesOf = (headers: Headers) => headers.getSetCookie().map(cookie => cookie.split(';')[0]);
const cookie = (headers: Headers, name: string) => cookiesOf(headers).find(pair => pair.startsWith(`${name}=`));

const login = (password = PASSWORD) => api(null, 'POST', '/auth/login', { email: camille.email, password });

// Login, refresh, forgot, reset and the Microsoft routes are public: no 401 nor 403 case.
// Their refusal is the 401 of a wrong credential or token, or a redirect to the login page

describe('POST /auth/login', () => {
  it('opens a session: 200 with the profile, access and refresh cookies, token stored', async () => {
    const res = await login();

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: camille.id, email: camille.email });
    expect(cookie(res.headers, 'access_token')).toBeDefined();
    expect(cookie(res.headers, 'refresh_token')).toBeDefined();
    expect(await prisma.refreshToken.count({ where: { userId: camille.id } })).toBe(1);
  });

  it('answers 401 to a wrong password', async () => {
    expect((await login('Mauvais-mot-de-passe')).status).toBe(401);
  });
});

describe('GET /auth/me', () => {
  it('answers with the profile of the session cookie', async () => {
    const { headers } = await login();
    const res = await api(cookie(headers, 'access_token')!, 'GET', '/auth/me');
    expect(res.status).toBe(200);
    expect(res.body.id).toBe(camille.id);
  });

  it('answers 401 without session', async () => {
    expect((await api(null, 'GET', '/auth/me')).status).toBe(401);
  });

  // No 403 case: every signed-in user reads their own profile
});

describe('POST /auth/refresh and POST /auth/logout', () => {
  it('rotates the refresh token (204), and refuses the old one afterwards', async () => {
    const old = cookie((await login()).headers, 'refresh_token')!;

    const refreshed = await api(old, 'POST', '/auth/refresh');
    expect(refreshed.status).toBe(204);
    expect(cookie(refreshed.headers, 'refresh_token')).not.toBe(old);

    expect((await api(old, 'POST', '/auth/refresh')).status).toBe(401);
  });

  it('answers 401 to a refresh without cookie', async () => {
    expect((await api(null, 'POST', '/auth/refresh')).status).toBe(401);
  });

  it('logs out (204): the refresh token is revoked', async () => {
    const refresh = cookie((await login()).headers, 'refresh_token')!;

    expect((await api(refresh, 'POST', '/auth/logout')).status).toBe(204);
    expect((await api(refresh, 'POST', '/auth/refresh')).status).toBe(401);
  });

  // Logout without cookie: nothing to revoke, still 204 so the front can always clear its state
  it('logs out without any cookie too (204)', async () => {
    expect((await api(null, 'POST', '/auth/logout')).status).toBe(204);
  });
});

// Low entropy on purpose: gitleaks (CI) flags a random-looking password as a leaked secret
const NEW_PASSWORD = 'nouveau-passe-42';

describe('PUT /auth/password', () => {
  const change = { currentPassword: PASSWORD, newPassword: NEW_PASSWORD };

  it('changes the password (204): the new one logs in, the old one no longer', async () => {
    expect((await api(camille, 'PUT', '/auth/password', change)).status).toBe(204);
    expect((await login(change.newPassword)).status).toBe(200);
    expect((await login()).status).toBe(401);
  });

  it('answers 401 without session', async () => {
    expect((await api(null, 'PUT', '/auth/password', change)).status).toBe(401);
  });

  // No 403 case: the route only ever changes the caller's own password
  it('answers 400 when the current password is wrong', async () => {
    const res = await api(camille, 'PUT', '/auth/password', { ...change, currentPassword: 'Faux-mot-de-passe' });
    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual([{ field: 'currentPassword', issue: 'incorrect' }]);
  });
});

describe('POST /auth/password/forgot and POST /auth/password/reset', () => {
  it('sends a link (202) that sets a new password once (204)', async () => {
    expect((await api(null, 'POST', '/auth/password/forgot', { email: camille.email })).status).toBe(202);
    // The mail is sent after the answer
    await vi.waitFor(() => expect(vi.mocked(sendResetLink)).toHaveBeenCalled(), { timeout: 5000 });
    const token = new URL(vi.mocked(sendResetLink).mock.lastCall![1]).searchParams.get('token')!;

    const reset = { token, newPassword: NEW_PASSWORD };
    expect((await api(null, 'POST', '/auth/password/reset', reset)).status).toBe(204);
    expect((await login(reset.newPassword)).status).toBe(200);
    expect((await api(null, 'POST', '/auth/password/reset', reset)).status).toBe(400);
  });

  it('answers 202 to an unknown email too, without sending anything', async () => {
    expect((await api(null, 'POST', '/auth/password/forgot', { email: 'inconnu@trinity.com' })).status).toBe(202);
    // The mail goes after the answer: a known email sent next marks when the first one is done
    expect((await api(null, 'POST', '/auth/password/forgot', { email: camille.email })).status).toBe(202);
    await vi.waitFor(() => expect(vi.mocked(sendResetLink)).toHaveBeenCalled(), { timeout: 5000 });

    expect(vi.mocked(sendResetLink)).toHaveBeenCalledOnce();
    expect(vi.mocked(sendResetLink)).toHaveBeenCalledWith(camille.email, expect.any(String));
    expect(await prisma.passwordResetToken.count()).toBe(1);
  });
});

describe('GET /auth/microsoft and /auth/microsoft/callback', () => {
  beforeEach(() => {
    vi.stubEnv('MICROSOFT_CLIENT_ID', 'client-id');
    vi.stubEnv('MICROSOFT_CLIENT_SECRET', 'client-secret');
    vi.stubEnv('MICROSOFT_REDIRECT_URI', 'http://localhost:3000/api/v1/auth/microsoft/callback');
  });

  // Starts a login and comes back from Microsoft with the state it was given
  const signInWithMicrosoft = async (email: string) => {
    const start = await api(null, 'GET', '/auth/microsoft');
    expect(start.status).toBe(302);
    expect(start.headers.get('location')).toMatch(/^https:\/\/login\.microsoftonline\.com\//);
    const state = new URL(start.headers.get('location')!).searchParams.get('state');
    vi.mocked(exchangeCode).mockResolvedValue({ microsoftId: 'ms-sub-123', email });
    return api(cookie(start.headers, 'ms_login')!, 'GET', `/auth/microsoft/callback?code=abc&state=${state}`);
  };

  it('redirects to Microsoft, then links the account found by email and opens a session', async () => {
    const res = await signInWithMicrosoft(camille.email);

    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('http://front.test/');
    expect(cookie(res.headers, 'access_token')).toBeDefined();
    expect((await prisma.user.findUniqueOrThrow({ where: { id: camille.id } })).microsoftId).toBe('ms-sub-123');
  });

  it('sends an unknown Microsoft account back to the login page, without session', async () => {
    const res = await signInWithMicrosoft('inconnu@trinity.com');

    expect(res.headers.get('location')).toBe('http://front.test/connexion?erreur=microsoft_compte_inconnu');
    expect(cookie(res.headers, 'access_token')).toBeUndefined();
  });
});
