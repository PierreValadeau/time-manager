import { DateTime } from 'luxon';

export type ClockSession = {
  clockIn: Date;
  clockOut: Date | null;
  correctedById?: string | null;
  breakMinutes?: number;
  breakSkipped?: boolean;
};

export type SessionStatus = 'open' | 'closed' | 'anomaly';
export type GroupBy = 'day' | 'week';

export type PeriodSummary = {
  period: string;
  workedMinutes: number;
  autoBreakMinutes: number;
  breakSkipped: boolean;
  firstClockIn: Date;
  lastClockOut: Date | null;
  sessions: number;
  // Contract, section 9: a period still containing an open session is flagged "open"
  status: 'open' | 'closed';
};

export type HoursSummary = {
  totalMinutes: number;
  periods: PeriodSummary[];
};

export type SummaryOptions = {
  groupBy: GroupBy;
  timezone: string;
  now: Date;
  anomalyThresholdHours: number;
};

// A day of 6 h or less has no break to take off
export const AUTO_BREAK_THRESHOLD_MINUTES = 6 * 60;

const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 3_600_000;

// A session longer than the threshold means a forgotten clock-out. It stays an anomaly
// once closed by the next POST /clocks, until a manager corrects it.
export function sessionStatus(
  session: ClockSession,
  now: Date,
  anomalyThresholdHours: number
): SessionStatus {
  const end = session.clockOut ?? now;
  const duration = end.getTime() - session.clockIn.getTime();
  if (duration > anomalyThresholdHours * MS_PER_HOUR && !session.correctedById) return 'anomaly';
  return session.clockOut ? 'closed' : 'open';
}

// Duration rounded down to the minute; an open session counts until `now`.
// Computed on UTC timestamps, so a DST change has no effect.
export function sessionMinutes(session: ClockSession, now: Date): number {
  const end = session.clockOut ?? now;
  const ms = end.getTime() - session.clockIn.getTime();
  return Math.max(0, Math.floor(ms / MS_PER_MINUTE));
}

// Local day (YYYY-MM-DD) or ISO week (YYYY-Www, starting Monday) of the clock-in
export function periodKey(date: Date, groupBy: GroupBy, timezone: string): string {
  const local = DateTime.fromJSDate(date, { zone: timezone });
  if (!local.isValid) throw new Error(`Invalid date or timezone: ${timezone}`);
  return groupBy === 'day' ? local.toISODate() : local.toFormat("kkkk-'W'WW");
}

// A long day clocked in one go, so the employee is asked about the break at clock-out.
// Two sessions in a day mean the break was clocked; an open session may still be split by one
export function unclockedBreak(session: ClockSession, sessionsInDay: number, now: Date): boolean {
  return (
    session.clockOut !== null &&
    sessionsInDay === 1 &&
    (session.breakMinutes ?? 0) > 0 &&
    sessionMinutes(session, now) > AUTO_BREAK_THRESHOLD_MINUTES
  );
}

// Taken off unless the employee declared they worked without a break
export function autoBreak(session: ClockSession, sessionsInDay: number, now: Date): number {
  if (!unclockedBreak(session, sessionsInDay, now) || session.breakSkipped) return 0;
  return session.breakMinutes ?? 0;
}

export function summarizeSessions(sessions: ClockSession[], options: SummaryOptions): HoursSummary {
  const { groupBy, timezone, now, anomalyThresholdHours } = options;
  const byPeriod = new Map<string, PeriodSummary>();
  // Anomalies included: that day was clocked in several parts too
  const sessionsByDay = new Map<string, number>();
  for (const { clockIn } of sessions) {
    const day = periodKey(clockIn, 'day', timezone);
    sessionsByDay.set(day, (sessionsByDay.get(day) ?? 0) + 1);
  }

  for (const session of sessions) {
    if (sessionStatus(session, now, anomalyThresholdHours) === 'anomaly') continue;

    // The whole session belongs to the day (or week) of its clock-in
    const key = periodKey(session.clockIn, groupBy, timezone);
    const sessionsInDay = sessionsByDay.get(periodKey(session.clockIn, 'day', timezone)) ?? 0;
    const autoBreakMinutes = autoBreak(session, sessionsInDay, now);
    const breakSkipped =
      Boolean(session.breakSkipped) && unclockedBreak(session, sessionsInDay, now);
    const minutes = sessionMinutes(session, now) - autoBreakMinutes;
    const status = session.clockOut ? 'closed' : 'open';
    const current = byPeriod.get(key);

    if (!current) {
      byPeriod.set(key, {
        period: key,
        workedMinutes: minutes,
        autoBreakMinutes,
        breakSkipped,
        firstClockIn: session.clockIn,
        lastClockOut: session.clockOut,
        sessions: 1,
        status,
      });
      continue;
    }

    current.workedMinutes += minutes;
    current.autoBreakMinutes += autoBreakMinutes;
    if (breakSkipped) current.breakSkipped = true;
    current.sessions += 1;
    if (status === 'open') current.status = 'open';
    if (session.clockIn < current.firstClockIn) current.firstClockIn = session.clockIn;
    if (session.clockOut && (!current.lastClockOut || session.clockOut > current.lastClockOut)) {
      current.lastClockOut = session.clockOut;
    }
  }

  const periods = [...byPeriod.values()].sort((a, b) => a.period.localeCompare(b.period));
  const totalMinutes = periods.reduce((sum, p) => sum + p.workedMinutes, 0);
  return { totalMinutes, periods };
}
