import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  anomalyThresholdHours,
  appTimezone,
  frontendUrl,
  mailConfig,
  lateToleranceMinutes,
  punctualityDeadlineMinutes,
  weeklyReferenceMinutes,
  workdayStartMinutes,
} from '../../../src/lib/config';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('anomalyThresholdHours', () => {
  it('defaults to 14 h, as in the contract, when the variable is missing', () => {
    vi.stubEnv('ANOMALY_THRESHOLD_HOURS', undefined);
    expect(anomalyThresholdHours()).toBe(14);
  });

  it('defaults to 14 h when the variable is empty', () => {
    vi.stubEnv('ANOMALY_THRESHOLD_HOURS', '');
    expect(anomalyThresholdHours()).toBe(14);
  });

  it('reads ANOMALY_THRESHOLD_HOURS', () => {
    vi.stubEnv('ANOMALY_THRESHOLD_HOURS', '10');
    expect(anomalyThresholdHours()).toBe(10);
  });

  it.each(['abc', '0', '-3'])('throws on an invalid value (%s)', (value) => {
    vi.stubEnv('ANOMALY_THRESHOLD_HOURS', value);
    expect(() => anomalyThresholdHours()).toThrow('ANOMALY_THRESHOLD_HOURS');
  });
});

describe('appTimezone', () => {
  it('defaults to Europe/Paris, as in the contract', () => {
    vi.stubEnv('APP_TIMEZONE', undefined);
    expect(appTimezone()).toBe('Europe/Paris');
    vi.stubEnv('APP_TIMEZONE', '');
    expect(appTimezone()).toBe('Europe/Paris');
  });

  it('reads APP_TIMEZONE', () => {
    vi.stubEnv('APP_TIMEZONE', 'America/Montreal');
    expect(appTimezone()).toBe('America/Montreal');
  });

  it('throws on an unknown timezone', () => {
    vi.stubEnv('APP_TIMEZONE', 'Mars/Olympus');
    expect(() => appTimezone()).toThrow('APP_TIMEZONE');
  });
});

describe('workdayStartMinutes', () => {
  it('defaults to 09:00 when the variable is missing', () => {
    vi.stubEnv('WORKDAY_START', undefined);
    expect(workdayStartMinutes()).toBe(540);
    vi.stubEnv('WORKDAY_START', '');
    expect(workdayStartMinutes()).toBe(540);
  });

  it('reads WORKDAY_START as minutes since midnight', () => {
    vi.stubEnv('WORKDAY_START', '08:30');
    expect(workdayStartMinutes()).toBe(510);
    vi.stubEnv('WORKDAY_START', '00:00');
    expect(workdayStartMinutes()).toBe(0);
    vi.stubEnv('WORKDAY_START', '23:59');
    expect(workdayStartMinutes()).toBe(1439);
  });

  it.each(['9:00', '24:00', '09:60', '09:00:00', '0900', 'abc'])('throws on an invalid value (%s)', (value) => {
    vi.stubEnv('WORKDAY_START', value);
    expect(() => workdayStartMinutes()).toThrow('WORKDAY_START');
  });
});

describe('lateToleranceMinutes', () => {
  it('defaults to 5 minutes when the variable is missing', () => {
    vi.stubEnv('LATE_TOLERANCE_MINUTES', undefined);
    expect(lateToleranceMinutes()).toBe(5);
    vi.stubEnv('LATE_TOLERANCE_MINUTES', '');
    expect(lateToleranceMinutes()).toBe(5);
  });

  it('reads LATE_TOLERANCE_MINUTES, 0 included', () => {
    vi.stubEnv('LATE_TOLERANCE_MINUTES', '10');
    expect(lateToleranceMinutes()).toBe(10);
    vi.stubEnv('LATE_TOLERANCE_MINUTES', '0');
    expect(lateToleranceMinutes()).toBe(0);
  });

  it.each(['abc', '-1', '2.5', ' ', '1e1', '1440'])('throws on an invalid value (%s)', (value) => {
    vi.stubEnv('LATE_TOLERANCE_MINUTES', value);
    expect(() => lateToleranceMinutes()).toThrow('LATE_TOLERANCE_MINUTES');
  });
});

describe('punctualityDeadlineMinutes', () => {
  it('adds the tolerance to the start, 09:05 by default', () => {
    vi.stubEnv('WORKDAY_START', undefined);
    vi.stubEnv('LATE_TOLERANCE_MINUTES', undefined);
    expect(punctualityDeadlineMinutes()).toBe(545);
  });

  it('accepts a deadline at 23:59', () => {
    vi.stubEnv('WORKDAY_START', '20:00');
    vi.stubEnv('LATE_TOLERANCE_MINUTES', '239');
    expect(punctualityDeadlineMinutes()).toBe(1439);
  });

  it('throws when start plus tolerance reaches midnight', () => {
    vi.stubEnv('WORKDAY_START', '20:00');
    vi.stubEnv('LATE_TOLERANCE_MINUTES', '600');
    expect(() => punctualityDeadlineMinutes()).toThrow('before midnight');
  });
});

describe('weeklyReferenceMinutes', () => {
  it('defaults to 35 h, returned in minutes, when the variable is missing', () => {
    vi.stubEnv('WEEKLY_REFERENCE_HOURS', undefined);
    expect(weeklyReferenceMinutes()).toBe(2100);
    vi.stubEnv('WEEKLY_REFERENCE_HOURS', '');
    expect(weeklyReferenceMinutes()).toBe(2100);
  });

  it('reads WEEKLY_REFERENCE_HOURS, half hours included', () => {
    vi.stubEnv('WEEKLY_REFERENCE_HOURS', '39');
    expect(weeklyReferenceMinutes()).toBe(2340);
    vi.stubEnv('WEEKLY_REFERENCE_HOURS', '37.5');
    expect(weeklyReferenceMinutes()).toBe(2250);
  });

  it.each(['abc', '0', '-35', '169', '35.33', ' ', '3.5e1'])('throws on an invalid value (%s)', (value) => {
    vi.stubEnv('WEEKLY_REFERENCE_HOURS', value);
    expect(() => weeklyReferenceMinutes()).toThrow('WEEKLY_REFERENCE_HOURS');
  });
});

describe('frontendUrl', () => {
  it.each(['http://front.test', 'https://front.test'])('reads FRONTEND_URL (%s)', url => {
    vi.stubEnv('FRONTEND_URL', url);
    expect(frontendUrl()).toBe(url);
  });

  // The links append /reset-password: a trailing slash would give //reset-password
  it('strips the trailing slashes', () => {
    vi.stubEnv('FRONTEND_URL', 'http://front.test//');
    expect(frontendUrl()).toBe('http://front.test');
  });

  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['not a URL', 'not a url'],
    ['without scheme', 'localhost:5173'],
    ['not http', 'ftp://front.test'],
  ])('throws when the variable is %s', (_label, value) => {
    vi.stubEnv('FRONTEND_URL', value);
    expect(() => frontendUrl()).toThrow('FRONTEND_URL');
  });

  it('accepts an https origin in production', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('FRONTEND_URL', 'https://front.test/');
    expect(frontendUrl()).toBe('https://front.test');
  });

  it.each(['http://front.test', 'https://front.test/app', 'https://https://front.test'])('refuses %s in production', url => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('FRONTEND_URL', url);
    expect(() => frontendUrl()).toThrow('https origin');
  });
});

describe('mailConfig', () => {
  const FROM = 'Time Manager <no-reply@front.test>';

  beforeEach(() => {
    vi.stubEnv('SMTP_HOST', 'smtp.test');
    vi.stubEnv('SMTP_PORT', '587');
    vi.stubEnv('SMTP_USER', 'user');
    vi.stubEnv('SMTP_PASSWORD', 'p@ss');
    vi.stubEnv('MAIL_FROM', FROM);
  });

  it('forces STARTTLS when there are credentials', () => {
    expect(mailConfig()).toEqual({
      host: 'smtp.test', port: 587, secure: false, requireTLS: true,
      auth: { user: 'user', pass: 'p@ss' }, from: FROM,
    });
  });

  it('uses TLS from the start on port 465', () => {
    vi.stubEnv('SMTP_PORT', '465');
    expect(mailConfig()).toMatchObject({ port: 465, secure: true, requireTLS: false });
  });

  it('accepts a server without credentials nor TLS (Mailpit)', () => {
    vi.stubEnv('SMTP_PORT', '1025');
    vi.stubEnv('SMTP_USER', '');
    vi.stubEnv('SMTP_PASSWORD', '');
    expect(mailConfig()).toEqual({
      host: 'smtp.test', port: 1025, secure: false, requireTLS: false, from: FROM,
    });
  });

  it('defaults to port 587', () => {
    vi.stubEnv('SMTP_PORT', '');
    expect(mailConfig().port).toBe(587);
  });

  it('accepts a bare address in MAIL_FROM', () => {
    vi.stubEnv('MAIL_FROM', 'no-reply@front.test');
    expect(mailConfig().from).toBe('no-reply@front.test');
  });

  it.each([
    ['SMTP_HOST', undefined],
    ['SMTP_HOST', ''],
    ['SMTP_PORT', 'abc'],
    ['SMTP_PORT', '0'],
    ['SMTP_PORT', '65536'],
    ['MAIL_FROM', undefined],
    ['MAIL_FROM', 'Time Manager'],
    ['MAIL_FROM', 'a@front.test\r\nBcc: b@front.test'],
  ])('throws when %s is %j', (name, value) => {
    vi.stubEnv(name, value);
    expect(() => mailConfig()).toThrow(name);
  });

  it.each(['SMTP_USER', 'SMTP_PASSWORD'])('throws without %s, and does not print the other one', name => {
    vi.stubEnv(name, '');
    expect(() => mailConfig()).toThrow(/^SMTP_USER and SMTP_PASSWORD must be set together$/);
  });
});
