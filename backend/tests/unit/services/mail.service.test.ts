import { inspect } from 'node:util';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import nodemailer from 'nodemailer';
import { sendResetLink, sendSetupLink } from '../../../src/services/mail.service';

// No SMTP server: the transport is mocked
const { sendMail } = vi.hoisted(() => ({ sendMail: vi.fn() }));
vi.mock('nodemailer', () => ({ default: { createTransport: vi.fn(() => ({ sendMail })) } }));

const EMAIL = 'jean.dupont@trinity.com';
const LINK = 'http://front.test/reset-password?token=abc';
const METHODS = ['log', 'info', 'warn', 'error', 'debug'] as const;

let consoleSpies: ReturnType<typeof vi.spyOn>[];

beforeEach(() => {
  vi.clearAllMocks();
  sendMail.mockReset().mockResolvedValue({});
  consoleSpies = METHODS.map(method => vi.spyOn(console, method).mockImplementation(() => {}));
  vi.stubEnv('SMTP_HOST', 'smtp.test');
  vi.stubEnv('SMTP_PORT', '587');
  vi.stubEnv('SMTP_USER', 'user');
  vi.stubEnv('SMTP_PASSWORD', 'secret');
  vi.stubEnv('MAIL_FROM', 'no-reply@front.test');
});

afterEach(() => {
  for (const spy of consoleSpies) spy.mockRestore();
  vi.unstubAllEnvs();
});

describe.each([
  ['sendSetupLink', sendSetupLink, 'Activez votre compte Time Manager', '72 heures'],
  ['sendResetLink', sendResetLink, 'Réinitialisation de votre mot de passe Time Manager', '15 minutes'],
])('%s', (_name, send, subject, lifetime) => {
  it('sends the link and its lifetime, in text and in HTML', async () => {
    await send(EMAIL, LINK);

    expect(sendMail).toHaveBeenCalledTimes(1);
    const mail = sendMail.mock.lastCall![0];
    expect(mail).toMatchObject({ from: 'no-reply@front.test', to: { address: EMAIL }, subject });
    expect(mail.text).toContain(LINK);
    expect(mail.text).toContain(lifetime);
    expect(mail.html).toContain(`href="${LINK}"`);
    expect(mail.html).toContain(lifetime);
  });

  it('uses the SMTP settings, with timeouts short enough for a request', async () => {
    await send(EMAIL, LINK);

    const options = vi.mocked(nodemailer.createTransport).mock.lastCall![0] as Record<string, unknown>;
    expect(options).toMatchObject({
      host: 'smtp.test', port: 587, requireTLS: true, auth: { user: 'user', pass: 'secret' },
    });
    for (const name of ['dnsTimeout', 'connectionTimeout', 'greetingTimeout', 'socketTimeout']) {
      expect(options[name]).toBeLessThanOrEqual(10_000);
    }
  });

  it('logs nothing: the link carries the token', async () => {
    await send(EMAIL, LINK);
    for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled();
  });

  // The callers log the whole error; inspect() shows what console.error would print
  it('rejects with the SMTP codes only, even if the server repeats the link', async () => {
    sendMail.mockRejectedValue(
      Object.assign(new Error(`550 rejected: ${LINK}`), {
        code: 'EMESSAGE', responseCode: 550, response: `550 ${LINK}`, rejected: [EMAIL],
      })
    );

    const err = await send(EMAIL, LINK).catch((e: unknown) => e);

    expect((err as Error).message).toBe('Mail not sent (EMESSAGE 550)');
    expect(inspect(err)).not.toContain('token=');
    expect(inspect(err)).not.toContain(EMAIL);
    for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled();
  });

  it('rejects on an error without a code', async () => {
    sendMail.mockRejectedValue(new Error(LINK));
    await expect(send(EMAIL, LINK)).rejects.toThrow(/^Mail not sent \(unknown error\)$/);
  });

  // PR #39 review: a silent return would let the caller believe the mail was sent
  it('rejects without an SMTP server, and does not try to send', async () => {
    vi.stubEnv('SMTP_HOST', '');
    await expect(send(EMAIL, LINK)).rejects.toThrow('SMTP_HOST');
    expect(sendMail).not.toHaveBeenCalled();
  });
});
