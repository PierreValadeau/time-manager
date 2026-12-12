import crypto from 'node:crypto';
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  MicrosoftAuthError, authorizeUrl, exchangeCode, microsoftConfig, newLoginAttempt, readIdToken,
  type MicrosoftConfig,
} from '../../../src/lib/microsoft';

const config: MicrosoftConfig = {
  clientId: 'client-id',
  clientSecret: 'client-secret',
  tenantId: 'common',
  redirectUri: 'http://localhost:3000/api/v1/auth/microsoft/callback',
};
const attempt = { state: 'the-state', nonce: 'the-nonce', codeVerifier: 'the-verifier' };
const TID = '11111111-2222-3333-4444-555555555555';
const NOW = new Date('2026-12-07T10:00:00.000Z');

// Unsigned token: readIdToken only reads the claims
const idToken = (claims: Record<string, unknown>) =>
  ['{"alg":"none"}', JSON.stringify(claims), ''].map(part => Buffer.from(part).toString('base64url')).join('.');

const validClaims = {
  aud: config.clientId,
  iss: `https://login.microsoftonline.com/${TID}/v2.0`,
  tid: TID,
  exp: NOW.getTime() / 1000 + 3600,
  nonce: attempt.nonce,
  sub: 'ms-sub-123',
  preferred_username: ' Jean.Dupont@Epitech.eu ',
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('microsoftConfig', () => {
  const stubAll = () => {
    vi.stubEnv('MICROSOFT_CLIENT_ID', 'id');
    vi.stubEnv('MICROSOFT_CLIENT_SECRET', 'secret');
    vi.stubEnv('MICROSOFT_TENANT_ID', '');
    vi.stubEnv('MICROSOFT_REDIRECT_URI', 'http://localhost:3000/cb');
  };

  it('reads the settings, tenant defaults to common', () => {
    stubAll();
    expect(microsoftConfig()).toEqual({
      clientId: 'id', clientSecret: 'secret', tenantId: 'common', redirectUri: 'http://localhost:3000/cb',
    });
  });

  it.each(['MICROSOFT_CLIENT_ID', 'MICROSOFT_CLIENT_SECRET', 'MICROSOFT_REDIRECT_URI'])('throws when %s is empty', name => {
    stubAll();
    vi.stubEnv(name, '');
    expect(() => microsoftConfig()).toThrow(/must be set/);
  });

  it.each(['organizations', 'consumers', '11111111-2222-3333-4444-555555555555'])('accepts the tenant %s', tenant => {
    stubAll();
    vi.stubEnv('MICROSOFT_TENANT_ID', tenant);
    expect(microsoftConfig().tenantId).toBe(tenant);
  });

  // The token's tid is a GUID: a domain name could never match it
  it('throws for a tenant given as a domain name', () => {
    stubAll();
    vi.stubEnv('MICROSOFT_TENANT_ID', 'trinity.onmicrosoft.com');
    expect(() => microsoftConfig()).toThrow(/tenant GUID/);
  });

  it('throws when the redirect URI is not a URL', () => {
    stubAll();
    vi.stubEnv('MICROSOFT_REDIRECT_URI', 'not a url');
    expect(() => microsoftConfig()).toThrow(/must be set/);
  });
});

describe('newLoginAttempt', () => {
  it('returns three different random base64url values', () => {
    const { state, nonce, codeVerifier } = newLoginAttempt();
    for (const value of [state, nonce, codeVerifier]) expect(value).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(new Set([state, nonce, codeVerifier]).size).toBe(3);
    expect(newLoginAttempt().state).not.toBe(state);
  });
});

describe('authorizeUrl', () => {
  it('targets the tenant authorize endpoint with state, nonce and an S256 PKCE challenge', () => {
    const url = new URL(authorizeUrl(config, attempt));
    expect(url.origin + url.pathname).toBe('https://login.microsoftonline.com/common/oauth2/v2.0/authorize');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: 'client-id',
      response_type: 'code',
      redirect_uri: config.redirectUri,
      response_mode: 'query',
      scope: 'openid profile email',
      state: 'the-state',
      nonce: 'the-nonce',
      code_challenge: crypto.createHash('sha256').update('the-verifier').digest('base64url'),
      code_challenge_method: 'S256',
      prompt: 'select_account',
    });
  });

  it('never puts the secret or the verifier in the URL', () => {
    const url = authorizeUrl(config, attempt);
    expect(url).not.toContain('client-secret');
    expect(url).not.toContain('the-verifier');
  });
});

describe('readIdToken', () => {
  it('returns the subject and the lowercased, trimmed sign-in email', () => {
    expect(readIdToken(idToken(validClaims), config, attempt.nonce, NOW)).toEqual({
      microsoftId: 'ms-sub-123',
      email: 'jean.dupont@epitech.eu',
    });
  });

  it.each([
    ['another audience', { aud: 'other-app' }, /another application/],
    ['an issuer of another tenant', { iss: 'https://login.microsoftonline.com/other/v2.0' }, /issuer/],
    ['no tenant id', { tid: undefined }, /issuer/],
    ['an expired token', { exp: NOW.getTime() / 1000 }, /Expired/],
    ['no expiry', { exp: undefined }, /Expired/],
    ['another nonce', { nonce: 'replayed' }, /nonce/],
    ['no subject', { sub: '' }, /subject/],
    ['no sign-in name', { preferred_username: undefined }, /sign-in email/],
    ['a sign-in name that is not an email', { preferred_username: 'jdupont' }, /sign-in email/],
  ])('rejects %s', (_label, override, message) => {
    expect(() => readIdToken(idToken({ ...validClaims, ...override }), config, attempt.nonce, NOW)).toThrow(message);
  });

  describe('with a single tenant configured', () => {
    it('accepts a token from that tenant, whatever the case', () => {
      const single = { ...config, tenantId: TID.toUpperCase() };
      expect(readIdToken(idToken(validClaims), single, attempt.nonce, NOW).microsoftId).toBe('ms-sub-123');
    });

    it('refuses a token from another tenant', () => {
      const other = '99999999-8888-7777-6666-555555555555';
      const claims = { ...validClaims, tid: other, iss: `https://login.microsoftonline.com/${other}/v2.0` };
      expect(() => readIdToken(idToken(claims), { ...config, tenantId: TID }, attempt.nonce, NOW)).toThrow(
        /another tenant/
      );
    });
  });

  it('ignores the email claim, which another tenant can set freely', () => {
    const claims = { ...validClaims, email: 'victim@epitech.eu', preferred_username: 'attacker@evil.example' };
    expect(readIdToken(idToken(claims), config, attempt.nonce, NOW).email).toBe('attacker@evil.example');
  });

  it.each(['not-a-jwt', 'a.b', 'a.!!!.c', `x.${Buffer.from('"text"').toString('base64url')}.y`])(
    'rejects the malformed token %s',
    token => {
      expect(() => readIdToken(token, config, attempt.nonce, NOW)).toThrow(MicrosoftAuthError);
    }
  );
});

describe('exchangeCode', () => {
  const tokenResponse = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

  it('posts the code with the secret and the PKCE verifier, then reads the id token', async () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    const fetchMock = vi.fn().mockResolvedValue(tokenResponse(200, { id_token: idToken(validClaims) }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(exchangeCode(config, 'the-code', attempt)).resolves.toEqual({
      microsoftId: 'ms-sub-123', email: 'jean.dupont@epitech.eu',
    });
    vi.useRealTimers();

    const [url, init] = fetchMock.mock.lastCall!;
    expect(url).toBe('https://login.microsoftonline.com/common/oauth2/v2.0/token');
    expect(init.method).toBe('POST');
    expect(Object.fromEntries(init.body as URLSearchParams)).toMatchObject({
      client_id: 'client-id',
      client_secret: 'client-secret',
      grant_type: 'authorization_code',
      code: 'the-code',
      redirect_uri: config.redirectUri,
      code_verifier: 'the-verifier',
    });
  });

  it('fails when Microsoft refuses the code', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(tokenResponse(400, { error: 'invalid_grant' })));
    await expect(exchangeCode(config, 'bad', attempt)).rejects.toThrow(/invalid_grant/);
  });

  it('fails when the answer is not JSON', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html>', { status: 502 })));
    await expect(exchangeCode(config, 'code', attempt)).rejects.toThrow(MicrosoftAuthError);
  });

  it('fails when the token endpoint is unreachable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')));
    await expect(exchangeCode(config, 'code', attempt)).rejects.toThrow(/unreachable/);
  });
});
