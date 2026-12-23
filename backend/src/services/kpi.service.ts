import { DateTime } from 'luxon';
import { isPublicHoliday } from '../lib/holidays';
import { periodKey, sessionStatus, summarizeSessions, type ClockSession } from './hours.service';

export type PunctualityOptions = {
  timezone: string;
  workdayStartMinutes: number;
  lateToleranceMinutes: number;
};

export type PunctualityDay = {
  day: string;
  firstClockIn: Date;
  punctual: boolean;
};

export type PunctualityCounts = {
  workedDays: number;
  punctualDays: number;
};

export type Punctuality = PunctualityCounts & {
  rate: number | null;
  days: PunctualityDay[];
};

export type PeriodOptions = {
  from: string;
  to: string;
  timezone: string;
  now: Date;
  anomalyThresholdHours: number;
};

// createdAt: weeks starting before the local day of account creation are not counted
// leaveDays: approved leave, as local days (YYYY-MM-DD)
export type WeekOptions = PeriodOptions & {
  createdAt?: Date;
  leaveDays?: ReadonlySet<string>;
};

export type OvertimeOptions = WeekOptions & {
  weeklyReferenceMinutes: number;
};

export type WeekOvertime = {
  week: string;
  workedMinutes: number;
  overtimeMinutes: number;
};

export type SkippedWeek = {
  week: string;
  reason: 'open' | 'anomaly' | 'leave';
};

export type Overtime = {
  overtimeMinutes: number | null;
  weeks: WeekOvertime[];
  skipped: SkippedWeek[];
};

// One decimal, null when no day was worked
export function punctualityRate(punctualDays: number, workedDays: number): number | null {
  if (workedDays === 0) return null;
  // Multiply first to keep exact halves (201/400 -> 50.3)
  return Math.round((punctualDays * 1000) / workedDays) / 10;
}

// Anomaly and open sessions count: the arrival is still real
export function computePunctuality(
  sessions: ClockSession[],
  options: PunctualityOptions
): Punctuality {
  const { timezone, workdayStartMinutes, lateToleranceMinutes } = options;
  const deadline = workdayStartMinutes + lateToleranceMinutes;
  const firstByDay = new Map<string, Date>();

  for (const session of sessions) {
    const day = periodKey(session.clockIn, 'day', timezone);
    const current = firstByDay.get(day);
    if (!current || session.clockIn < current) firstByDay.set(day, session.clockIn);
  }

  const days = [...firstByDay.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([day, firstClockIn]) => {
      // Local wall clock, seconds ignored
      const local = DateTime.fromJSDate(firstClockIn, { zone: timezone });
      return { day, firstClockIn, punctual: local.hour * 60 + local.minute <= deadline };
    });

  const punctualDays = days.filter(d => d.punctual).length;
  return {
    workedDays: days.length,
    punctualDays,
    rate: punctualityRate(punctualDays, days.length),
    days,
  };
}

// ISO week keys entirely inside [from, to] and, with endedBy, finished by then
export function completeWeeks(
  from: string,
  to: string,
  timezone: string,
  endedBy?: Date
): string[] {
  const first = DateTime.fromISO(from, { zone: timezone }).startOf('day');
  const last = DateTime.fromISO(to, { zone: timezone });
  if (!first.isValid || !last.isValid) throw new Error(`Invalid date or timezone: ${from}, ${to}`);
  const dayAfterTo = last.plus({ days: 1 }).startOf('day');

  let monday = first.weekday === 1 ? first : first.plus({ weeks: 1 }).startOf('week');
  const weeks: string[] = [];
  while (monday.plus({ weeks: 1 }) <= dayAfterTo) {
    const next = monday.plus({ weeks: 1 });
    if (endedBy && next.toJSDate() > endedBy) break;
    weeks.push(periodKey(monday.toJSDate(), 'week', timezone));
    monday = next;
  }
  return weeks;
}

// Monday to Friday: the weekly reference is spread over these days
export const WORKDAYS_PER_WEEK = 5;

// Workdays of an ISO week on approved leave or public holiday; a weekend day changes nothing
export function weekDaysOff(
  week: string,
  timezone: string,
  leaveDays: ReadonlySet<string> = new Set()
): number {
  const monday = DateTime.fromJSDate(weekStart(week, timezone), { zone: timezone });
  return Array.from({ length: WORKDAYS_PER_WEEK }, (_, i) => monday.plus({ days: i }).toISODate()!)
    .filter(day => leaveDays.has(day) || isPublicHoliday(day)).length;
}

export type WeekTotal = {
  week: string;
  workedMinutes: number;
};

// Complete, finished weeks only; a week with an open or anomaly session has an unreliable total.
// Shared by overtime and the team averages, so both cover the same weeks
export function finishedWeekTotals(
  sessions: ClockSession[],
  options: WeekOptions
): { weeks: WeekTotal[]; skipped: SkippedWeek[] } {
  const { from, to, timezone, now, anomalyThresholdHours, createdAt, leaveDays } = options;
  const createdDay =
    createdAt && DateTime.fromJSDate(createdAt, { zone: timezone }).startOf('day').toJSDate();
  const weeks = completeWeeks(from, to, timezone, now).filter(
    week => !createdDay || weekStart(week, timezone) >= createdDay
  );
  const summary = summarizeSessions(sessions, {
    groupBy: 'week',
    timezone,
    now,
    anomalyThresholdHours,
  });
  const byWeek = new Map(summary.periods.map(p => [p.period, p]));
  const anomalyWeeks = new Set(
    sessions
      .filter(s => sessionStatus(s, now, anomalyThresholdHours) === 'anomaly')
      .map(s => periodKey(s.clockIn, 'week', timezone))
  );

  const counted: WeekTotal[] = [];
  const skipped: SkippedWeek[] = [];
  for (const week of weeks) {
    const period = byWeek.get(week);
    // Hours clocked during a week off still count: its reference is then 0
    const clocked = period !== undefined || anomalyWeeks.has(week);
    if (!clocked && weekDaysOff(week, timezone, leaveDays) === WORKDAYS_PER_WEEK) {
      skipped.push({ week, reason: 'leave' });
      continue;
    }
    if (anomalyWeeks.has(week)) {
      skipped.push({ week, reason: 'anomaly' });
      continue;
    }
    if (period?.status === 'open') {
      skipped.push({ week, reason: 'open' });
      continue;
    }
    // A complete week without any clock counts 0
    counted.push({ week, workedMinutes: period?.workedMinutes ?? 0 });
  }
  return { weeks: counted, skipped };
}

export function computeOvertime(sessions: ClockSession[], options: OvertimeOptions): Overtime {
  const { weeklyReferenceMinutes, ...weekOptions } = options;
  const { weeks, skipped } = finishedWeekTotals(sessions, weekOptions);
  const { timezone, leaveDays } = options;
  const counted = weeks.map(({ week, workedMinutes }) => {
    // 35 h with one day off (leave or public holiday) gives a reference of 28 h
    const workdays = WORKDAYS_PER_WEEK - weekDaysOff(week, timezone, leaveDays);
    const reference = Math.round((weeklyReferenceMinutes * workdays) / WORKDAYS_PER_WEEK);
    return { week, workedMinutes, overtimeMinutes: Math.max(0, workedMinutes - reference) };
  });

  return {
    overtimeMinutes: counted.length ? counted.reduce((sum, w) => sum + w.overtimeMinutes, 0) : null,
    weeks: counted,
    skipped,
  };
}

export type DayTotal = {
  day: string;
  workedMinutes: number;
  breakSkipped: boolean;
};

// Worked days of [from, to] that are over: today and a day with an open session are partial.
// Anomaly-only days have no period (summarizeSessions leaves anomalies out)
export function finishedDayTotals(sessions: ClockSession[], options: PeriodOptions): DayTotal[] {
  const { from, to, timezone, now, anomalyThresholdHours } = options;
  const today = periodKey(now, 'day', timezone);
  const summary = summarizeSessions(sessions, {
    groupBy: 'day',
    timezone,
    now,
    anomalyThresholdHours,
  });

  const anomalyDays = new Set(
    sessions
      .filter(s => sessionStatus(s, now, anomalyThresholdHours) === 'anomaly')
      .map(s => periodKey(s.clockIn, 'day', timezone))
  );
  return summary.periods
    .filter(p => p.status !== 'open' && !anomalyDays.has(p.period))
    .filter(p => p.period < today && p.period >= from && p.period <= to)
    .map(p => ({ day: p.period, workedMinutes: p.workedMinutes, breakSkipped: p.breakSkipped }));
}

// Local Monday 00:00 of an ISO week label (2026-W41)
export function weekStart(week: string, timezone: string): Date {
  const start = DateTime.fromISO(week, { zone: timezone });
  if (!start.isValid) throw new Error(`Invalid week or timezone: ${week}, ${timezone}`);
  return start.toJSDate();
}

export function averageMinutes(totalMinutes: number, count: number): number | null {
  return count === 0 ? null : Math.round(totalMinutes / count);
}

export type TeamMemberSessions = {
  userId: string;
  firstName: string;
  lastName: string;
  sessions: ClockSession[];
  createdAt?: Date;
  leaveDays?: ReadonlySet<string>;
};

export type MemberAverages = {
  userId: string;
  firstName: string;
  lastName: string;
  averageDailyMinutes: number | null;
  averageWeeklyMinutes: number | null;
  // Finished days over 6 h declared without break, for the manager to check
  daysWithoutBreak: number;
};

export type TeamAverages = {
  averageDailyMinutes: number | null;
  averageWeeklyMinutes: number | null;
  members: MemberAverages[];
};

// Team averages pool every counted day (or week) of every member, not an average of averages
export function computeTeamAverages(
  members: TeamMemberSessions[],
  options: PeriodOptions
): TeamAverages {
  const totals = { dayMinutes: 0, days: 0, weekMinutes: 0, weeks: 0 };

  const result = members.map(({ userId, firstName, lastName, sessions, createdAt, leaveDays }) => {
    const days = finishedDayTotals(sessions, options);
    // No worked day in the period (leave, new hire): no weekly average rather than 0
    // A week with a day off is not a typical week: it would lower the average
    const weeks = days.length
      ? finishedWeekTotals(sessions, { ...options, createdAt, leaveDays }).weeks.filter(
          ({ week }) => weekDaysOff(week, options.timezone, leaveDays) === 0
        )
      : [];
    const dayMinutes = days.reduce((sum, d) => sum + d.workedMinutes, 0);
    const weekMinutes = weeks.reduce((sum, w) => sum + w.workedMinutes, 0);

    totals.dayMinutes += dayMinutes;
    totals.days += days.length;
    totals.weekMinutes += weekMinutes;
    totals.weeks += weeks.length;

    return {
      userId,
      firstName,
      lastName,
      averageDailyMinutes: averageMinutes(dayMinutes, days.length),
      averageWeeklyMinutes: averageMinutes(weekMinutes, weeks.length),
      daysWithoutBreak: days.filter(d => d.breakSkipped).length,
    };
  });

  return {
    averageDailyMinutes: averageMinutes(totals.dayMinutes, totals.days),
    averageWeeklyMinutes: averageMinutes(totals.weekMinutes, totals.weeks),
    members: result,
  };
}

// Rate from summed days, not an average of rates
export function aggregatePunctuality(
  items: PunctualityCounts[]
): PunctualityCounts & { rate: number | null } {
  const workedDays = items.reduce((sum, i) => sum + i.workedDays, 0);
  const punctualDays = items.reduce((sum, i) => sum + i.punctualDays, 0);
  return { workedDays, punctualDays, rate: punctualityRate(punctualDays, workedDays) };
}

export function aggregateOvertime(items: { overtimeMinutes: number | null }[]): number | null {
  const values = items.map(i => i.overtimeMinutes).filter((v): v is number => v !== null);
  return values.length ? values.reduce((sum, v) => sum + v, 0) : null;
}

export type ReportEmployee = {
  userId: string;
  createdAt: Date;
  sessions: ClockSession[];
  leaveDays?: ReadonlySet<string>;
};

export type ReportTeam = {
  teamId: string;
  name: string;
  memberIds: string[];
};

export type ReportOptions = OvertimeOptions & Omit<PunctualityOptions, 'timezone'>;

export type TeamKpis = {
  teamId: string;
  name: string;
  punctualityRate: number | null;
  overtimeMinutes: number | null;
};

export type KpiReport = {
  employees: number;
  punctualityRate: number | null;
  overtimeMinutes: number | null;
  byTeam: TeamKpis[];
};

// Computed once per employee, then aggregated: a member of two teams counts once globally
export function computeReport(
  teams: ReportTeam[],
  employees: ReportEmployee[],
  options: ReportOptions
): KpiReport {
  const kpis = new Map(
    employees.map(({ userId, createdAt, sessions, leaveDays }) => [
      userId,
      {
        ...computePunctuality(sessions, options),
        overtimeMinutes: computeOvertime(sessions, { ...options, createdAt, leaveDays }).overtimeMinutes,
      },
    ])
  );
  const all = [...kpis.values()];

  return {
    employees: kpis.size,
    punctualityRate: aggregatePunctuality(all).rate,
    overtimeMinutes: aggregateOvertime(all),
    byTeam: teams.map(({ teamId, name, memberIds }) => {
      const members = memberIds.flatMap(id => kpis.get(id) ?? []);
      return {
        teamId,
        name,
        punctualityRate: aggregatePunctuality(members).rate,
        overtimeMinutes: aggregateOvertime(members),
      };
    }),
  };
}
