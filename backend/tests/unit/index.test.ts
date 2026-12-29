import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import app from '../../src/app';

vi.mock('dotenv/config', () => ({}));
vi.mock('../../src/app', () => ({ default: { listen: vi.fn() } }));

const start = () => import('../../src/index.js');

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.stubEnv('FRONTEND_URL', 'http://front.test');
  vi.stubEnv('SMTP_HOST', 'smtp.test');
  vi.stubEnv('MAIL_FROM', 'no-reply@front.test');
  vi.stubEnv('JWT_SECRET', 'test-secret-that-is-at-least-32-characters');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it.each(['', 'short-secret'])('does not start when JWT_SECRET is "%s"', async secret => {
  vi.stubEnv('JWT_SECRET', secret);
  await expect(start()).rejects.toThrow('JWT_SECRET');
  expect(app.listen).not.toHaveBeenCalled();
});

it('starts with a warning, without any value, when Microsoft is misconfigured', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.stubEnv('MICROSOFT_CLIENT_ID', '');
  vi.stubEnv('MICROSOFT_CLIENT_SECRET', 'the-secret');
  await start();
  expect(app.listen).toHaveBeenCalled();
  expect(warn).toHaveBeenCalledOnce();
  expect(String(warn.mock.lastCall)).not.toContain('the-secret');
});
