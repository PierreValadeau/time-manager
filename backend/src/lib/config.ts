import { IANAZone } from 'luxon';

// Contract, section 9: a session open longer than this is a forgotten clock-out (anomaly)
export function anomalyThresholdHours(): number {
  const raw = process.env.ANOMALY_THRESHOLD_HOURS;
  if (raw === undefined || raw === '') return 14;

  const hours = Number(raw);
  if (!Number.isFinite(hours) || hours <= 0) {
    throw new Error('ANOMALY_THRESHOLD_HOURS must be a positive number');
  }
  return hours;
}

// Contract, section 9: hours are stored in UTC, days and weeks are local to this timezone
export function appTimezone(): string {
  const zone = process.env.APP_TIMEZONE || 'Europe/Paris';
  if (!IANAZone.isValidZone(zone)) {
    throw new Error('APP_TIMEZONE must be a valid IANA timezone, e.g. Europe/Paris');
  }
  return zone;
}

// Expected start of the workday, local time HH:mm, as minutes since midnight
export function workdayStartMinutes(): number {
  const raw = process.env.WORKDAY_START;
  if (raw === undefined || raw === '') return 9 * 60;

  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(raw);
  if (!match) throw new Error('WORKDAY_START must be a local time HH:mm, e.g. 09:00');
  return Number(match[1]) * 60 + Number(match[2]);
}

// Expected tolerance for late arrivals, in minutes
export function lateToleranceMinutes(): number {
  const raw = process.env.LATE_TOLERANCE_MINUTES;
  if (raw === undefined || raw === '') return 5;

  // Digits only: Number() accepts ' ' and '1e1'
  const minutes = /^\d+$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isInteger(minutes) || minutes < 0 || minutes >= 24 * 60) {
    throw new Error('LATE_TOLERANCE_MINUTES must be an integer from 0 to 1439');
  }
  return minutes;
}

// Start plus tolerance must stay before midnight, or every arrival is on time
export function punctualityDeadlineMinutes(): number {
  const deadline = workdayStartMinutes() + lateToleranceMinutes();
  if (deadline >= 24 * 60) {
    throw new Error('WORKDAY_START plus LATE_TOLERANCE_MINUTES must stay before midnight');
  }
  return deadline;
}

// Weekly reference duration, read in hours and returned in minutes
export function weeklyReferenceMinutes(): number {
  const raw = process.env.WEEKLY_REFERENCE_HOURS;
  if (raw === undefined || raw === '') return 35 * 60;

  const hours = /^\d+(\.\d+)?$/.test(raw) ? Number(raw) : NaN;
  // Whole minutes only: 37.5 ok, 35.33 not
  if (!Number.isFinite(hours) || hours <= 0 || hours > 168 || !Number.isInteger(hours * 60)) {
    throw new Error(
      'WEEKLY_REFERENCE_HOURS must be a positive number of hours, at most 168, in whole minutes (e.g. 37.5)'
    );
  }
  return hours * 60;
}

// Read at call time; a missing or invalid value must fail before anything is written
export function frontendUrl(): string {
  const value = process.env.FRONTEND_URL;
  // URL.canParse('localhost:5173') is true: "localhost:" is read as the scheme
  const protocol = value && URL.canParse(value) ? new URL(value).protocol : undefined;
  if (!value || (protocol !== 'http:' && protocol !== 'https:')) {
    throw new Error('FRONTEND_URL must be an http or https URL, e.g. http://localhost:5173');
  }
  const url = value.replace(/\/+$/, '');
  // Catches DOMAIN=https://example.com, which gives https://https://example.com
  if (process.env.NODE_ENV === 'production' && !/^https:\/\/[^/?#]+$/.test(url)) {
    throw new Error('FRONTEND_URL must be an https origin without a path in production, e.g. https://example.com');
  }
  return url;
}

export type MailConfig = {
  host: string;
  port: number;
  secure: boolean;
  requireTLS: boolean;
  auth?: { user: string; pass: string };
  from: string;
};

// SMTP server for the setup and reset links. Error messages never include a value: one of them is a password
export function mailConfig(): MailConfig {
  const host = process.env.SMTP_HOST;
  if (!host) throw new Error('SMTP_HOST must be set (dev: Mailpit, see .env.example)');

  const rawPort = process.env.SMTP_PORT || '587';
  const port = /^\d+$/.test(rawPort) ? Number(rawPort) : NaN;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('SMTP_PORT must be an integer from 1 to 65535');
  }

  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASSWORD;
  if (Boolean(user) !== Boolean(pass)) {
    throw new Error('SMTP_USER and SMTP_PASSWORD must be set together');
  }

  // Bare address or "Name <address>"
  const from = process.env.MAIL_FROM;
  if (!from || !/^(?:[^<>\r\n]*<[^\s<>@]+@[^\s<>@]+>|[^\s<>@]+@[^\s<>@]+)$/.test(from)) {
    throw new Error('MAIL_FROM must be an email address, e.g. Time Manager <no-reply@example.com>');
  }

  // 465 is TLS from the first byte; other ports upgrade with STARTTLS, mandatory
  // as soon as there is a password to protect (Mailpit has neither)
  const secure = port === 465;
  return {
    host,
    port,
    secure,
    requireTLS: !secure && Boolean(user),
    ...(user && pass ? { auth: { user, pass } } : {}),
    from,
  };
}
