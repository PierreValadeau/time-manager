import { describe, it, expect, vi, afterEach } from 'vitest';
import { sendResetLink, sendSetupLink } from '../../../src/services/mail.service';

const EMAIL = 'jean.dupont@trinity.com';
const LINK = 'http://front.test/reset-password?token=abc';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe.each([
  ['sendSetupLink', sendSetupLink],
  ['sendResetLink', sendResetLink],
])('%s', (_name, send) => {
  it('logs the link outside production', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.stubEnv('NODE_ENV', 'development');

    await send(EMAIL, LINK);

    expect(info).toHaveBeenCalledWith(expect.stringContaining(EMAIL));
    expect(info).toHaveBeenCalledWith(expect.stringContaining('token=abc'));
  });

  // PR #39 review: a silent return would let the caller believe the mail was sent
  it('rejects in production, with a message that carries neither the email nor the link', async () => {
    vi.stubEnv('NODE_ENV', 'production');

    // Anchored: the callers log the whole error, and a plain string would only match a part of it
    await expect(send(EMAIL, LINK)).rejects.toThrow(/^No mail provider configured$/);
  });

  it('logs nothing in production: the link carries the token', async () => {
    const spies = (['log', 'info', 'warn', 'error'] as const).map(method =>
      vi.spyOn(console, method).mockImplementation(() => {}),
    );
    vi.stubEnv('NODE_ENV', 'production');

    await expect(send(EMAIL, LINK)).rejects.toThrow();

    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});
