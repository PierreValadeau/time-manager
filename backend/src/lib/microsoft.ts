import crypto from 'node:crypto';

const AUTHORITY = 'https://login.microsoftonline.com';
const SCOPE = 'openid profile email';
const TOKEN_TIMEOUT_MS = 10_000;
const MULTI_TENANT = new Set(['common', 'organizations', 'consumers']);
const TENANT_GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type MicrosoftConfig = {
  clientId: string;
  clientSecret: string;
  tenantId: string;
  redirectUri: string;
};

export type MicrosoftIdentity = {
  microsoftId: string;
  email: string;
};

// Values kept in a cookie between the redirect to Microsoft and the callback
export type MicrosoftLoginAttempt = { state: string; nonce: string; codeVerifier: string };

// Read at call time: a teammate without the secret can still start the API and log in by email
export function microsoftConfig(): MicrosoftConfig {
  const clientId = process.env.MICROSOFT_CLIENT_ID;
  const clientSecret = process.env.MICROSOFT_CLIENT_SECRET;
  const tenantId = process.env.MICROSOFT_TENANT_ID || 'common';
  const redirectUri = process.env.MICROSOFT_REDIRECT_URI;
  if (!clientId || !clientSecret || !redirectUri || !URL.canParse(redirectUri)) {
    throw new Error(
      'MICROSOFT_CLIENT_ID, MICROSOFT_CLIENT_SECRET and MICROSOFT_REDIRECT_URI must be set'
    );
  }
  // A GUID, not a domain name: readIdToken compares it with the token's tid
  if (!MULTI_TENANT.has(tenantId) && !TENANT_GUID.test(tenantId)) {
    throw new Error('MICROSOFT_TENANT_ID must be common, organizations, consumers or a tenant GUID');
  }
  return { clientId, clientSecret, tenantId, redirectUri };
}

const randomValue = () => crypto.randomBytes(32).toString('base64url');

export function newLoginAttempt(): MicrosoftLoginAttempt {
  return { state: randomValue(), nonce: randomValue(), codeVerifier: randomValue() };
}

export function authorizeUrl(config: MicrosoftConfig, attempt: MicrosoftLoginAttempt): string {
  const url = new URL(`${AUTHORITY}/${encodeURIComponent(config.tenantId)}/oauth2/v2.0/authorize`);
  url.search = new URLSearchParams({
    client_id: config.clientId,
    response_type: 'code',
    redirect_uri: config.redirectUri,
    response_mode: 'query',
    scope: SCOPE,
    state: attempt.state,
    nonce: attempt.nonce,
    code_challenge: crypto.createHash('sha256').update(attempt.codeVerifier).digest('base64url'),
    code_challenge_method: 'S256',
    prompt: 'select_account',
  }).toString();
  return url.toString();
}

// Any failure of the exchange or of the id token: the callback answers with a generic error
export class MicrosoftAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MicrosoftAuthError';
  }
}

function decodeJwtPayload(token: string): Record<string, unknown> {
  const parts = token.split('.');
  if (parts.length !== 3) throw new MicrosoftAuthError('Malformed id token');
  try {
    const payload: unknown = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    if (typeof payload !== 'object' || payload === null) throw new Error('not an object');
    return payload as Record<string, unknown>;
  } catch {
    throw new MicrosoftAuthError('Malformed id token');
  }
}

// Signature not checked: received directly from Microsoft over TLS for our secret (OIDC Core 3.1.3.7)
export function readIdToken(
  idToken: string,
  config: MicrosoftConfig,
  nonce: string,
  now: Date = new Date()
): MicrosoftIdentity {
  const claims = decodeJwtPayload(idToken);
  const { aud, iss, tid, exp, sub, preferred_username: username } = claims;

  if (aud !== config.clientId)
    throw new MicrosoftAuthError('Id token issued for another application');
  if (typeof tid !== 'string' || iss !== `${AUTHORITY}/${tid}/v2.0`) {
    throw new MicrosoftAuthError('Unexpected id token issuer');
  }
  // Single-tenant setting (production): a token from any other tenant is refused
  if (!MULTI_TENANT.has(config.tenantId) && tid.toLowerCase() !== config.tenantId.toLowerCase()) {
    throw new MicrosoftAuthError('Id token from another tenant');
  }
  if (typeof exp !== 'number' || exp * 1000 <= now.getTime())
    throw new MicrosoftAuthError('Expired id token');
  if (claims.nonce !== nonce) throw new MicrosoftAuthError('Id token nonce mismatch');
  if (typeof sub !== 'string' || sub === '')
    throw new MicrosoftAuthError('Id token without subject');

  // preferred_username, not email: the email claim can be set freely in another tenant,
  // while a work account's sign-in name uses a domain its tenant has verified
  if (typeof username !== 'string' || !/^[^\s@]+@[^\s@]+$/.test(username.trim())) {
    throw new MicrosoftAuthError('Id token without a usable sign-in email');
  }
  return { microsoftId: sub, email: username.trim().toLowerCase() };
}

export async function exchangeCode(
  config: MicrosoftConfig,
  code: string,
  attempt: MicrosoftLoginAttempt
): Promise<MicrosoftIdentity> {
  let response: Response;
  try {
    response = await fetch(
      `${AUTHORITY}/${encodeURIComponent(config.tenantId)}/oauth2/v2.0/token`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: config.clientId,
          client_secret: config.clientSecret,
          grant_type: 'authorization_code',
          code,
          redirect_uri: config.redirectUri,
          code_verifier: attempt.codeVerifier,
          scope: SCOPE,
        }),
        signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS),
      }
    );
  } catch (err) {
    throw new MicrosoftAuthError(`Token endpoint unreachable: ${(err as Error).message}`);
  }

  const body = (await response.json().catch(() => null)) as {
    id_token?: unknown;
    error?: unknown;
  } | null;
  if (!response.ok || typeof body?.id_token !== 'string') {
    throw new MicrosoftAuthError(
      `Token exchange failed (${response.status} ${String(body?.error ?? '')})`
    );
  }
  return readIdToken(body.id_token, config, attempt.nonce);
}
