import { describe, expect, it } from 'vitest';
import type { ClockSession } from '../../../src/services/hours.service';
import {
  aggregateOvertime,
  aggregatePunctuality,
  averageMinutes,
  completeWeeks,
  computeOvertime,
  computePunctuality,
  computeReport,
  computeTeamAverages,
  finishedDayTotals,
  finishedWeekTotals,
  punctualityRate,
  weekDaysOff,
  type OvertimeOptions,
  type PeriodOptions,
  type PunctualityOptions,
  type ReportOptions,
  type TeamMemberSessions,
} from '../../../src/services/kpi.service';

const TZ = 'Europe/Paris';
const NOW = new Date('2026-11-03T12:00:00Z');

const session = (clockIn: string, clockOut: string | null): ClockSession => ({
  clockIn: new Date(clockIn),
  clockOut: clockOut ? new Date(clockOut) : null,
});

// Closed session of `minutes` from clockIn
const worked = (clockIn: string, minutes: number): ClockSession => ({
  clockIn: new Date(clockIn),
  clockOut: new Date(new Date(clockIn).getTime() + minutes * 60_000),
});

// One session per date, from 07:00 UTC
const days = (dates: string[], minutes: number): ClockSession[] =>
  dates.map((date) => worked(`${date}T07:00:00Z`, minutes));

// Monday to Friday of three ISO weeks of October 2026
const W41 = ['2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09'];
const W42 = ['2026-10-12', '2026-10-13', '2026-10-14', '2026-10-15', '2026-10-16'];
const W43 = ['2026-10-19', '2026-10-20', '2026-10-21', '2026-10-22', '2026-10-23'];

const punctualityOptions = (overrides: Partial<PunctualityOptions> = {}): PunctualityOptions => ({
  timezone: TZ,
  workdayStartMinutes: 540, // 09:00
  lateToleranceMinutes: 5,
  ...overrides,
});

const overtimeOptions = (overrides: Partial<OvertimeOptions> = {}): OvertimeOptions => ({
  from: '2026-10-01',
  to: '2026-10-31',
  timezone: TZ,
  now: NOW,
  anomalyThresholdHours: 14,
  weeklyReferenceMinutes: 2100, // 35 h
  ...overrides,
});

describe('punctualityRate', () => {
  it('returns a percentage with one decimal', () => {
    expect(punctualityRate(32, 35)).toBe(91.4);
  });

  it('rounds an exact half up', () => {
    // 50.25 %: dividing first would give 50.2
    expect(punctualityRate(201, 400)).toBe(50.3);
  });

  it('returns 100 and 0 at the bounds', () => {
    expect(punctualityRate(20, 20)).toBe(100);
    expect(punctualityRate(0, 20)).toBe(0);
  });

  it('returns null when no day was worked', () => {
    expect(punctualityRate(0, 0)).toBeNull();
  });
});

describe('computePunctuality', () => {
  // Before 25 October 2026, Paris is UTC+2: 09:05 local = 07:05 UTC
  it('counts an arrival at 09:05 as on time, tolerance included', () => {
    const result = computePunctuality(
      [session('2026-10-05T07:05:00Z', '2026-10-05T15:00:00Z')],
      punctualityOptions(),
    );
    expect(result).toEqual({
      workedDays: 1,
      punctualDays: 1,
      rate: 100,
      days: [{ day: '2026-10-05', firstClockIn: new Date('2026-10-05T07:05:00Z'), punctual: true }],
    });
  });

  it('counts an arrival at 09:06 as late', () => {
    const result = computePunctuality([session('2026-10-05T07:06:00Z', null)], punctualityOptions());
    expect(result).toMatchObject({ workedDays: 1, punctualDays: 0, rate: 0 });
  });

  it('truncates the seconds: 09:05:59 is still on time', () => {
    const result = computePunctuality([session('2026-10-05T07:05:59Z', null)], punctualityOptions());
    expect(result.days[0].punctual).toBe(true);
  });

  it('uses the first clock-in of the day, not the one after lunch', () => {
    const result = computePunctuality(
      [
        session('2026-10-05T06:50:00Z', '2026-10-05T10:00:00Z'), // 08:50
        session('2026-10-05T11:30:00Z', '2026-10-05T15:00:00Z'), // 13:30
      ],
      punctualityOptions(),
    );
    expect(result.days).toEqual([
      { day: '2026-10-05', firstClockIn: new Date('2026-10-05T06:50:00Z'), punctual: true },
    ]);
  });

  it('finds the first clock-in whatever the session order, and sorts days', () => {
    const result = computePunctuality(
      [
        session('2026-10-06T07:00:00Z', null),
        session('2026-10-05T11:30:00Z', '2026-10-05T15:00:00Z'), // 13:30
        session('2026-10-05T07:20:00Z', '2026-10-05T10:00:00Z'), // 09:20, late
      ],
      punctualityOptions(),
    );
    expect(result.days.map((d) => [d.day, d.firstClockIn, d.punctual])).toEqual([
      ['2026-10-05', new Date('2026-10-05T07:20:00Z'), false],
      ['2026-10-06', new Date('2026-10-06T07:00:00Z'), true],
    ]);
  });

  it('uses the local day, not the UTC day', () => {
    // 23:30 UTC on the 5th = 01:30 in Paris on the 6th
    const result = computePunctuality([session('2026-10-05T23:30:00Z', null)], punctualityOptions());
    expect(result.days).toEqual([
      { day: '2026-10-06', firstClockIn: new Date('2026-10-05T23:30:00Z'), punctual: true },
    ]);
  });

  it('follows summer time: 09:05 local is 07:05 UTC after 29 March', () => {
    const onTime = computePunctuality([session('2026-03-30T07:05:00Z', null)], punctualityOptions());
    const late = computePunctuality([session('2026-03-30T07:06:00Z', null)], punctualityOptions());
    expect(onTime.days[0].punctual).toBe(true);
    expect(late.days[0].punctual).toBe(false);
  });

  it('follows winter time: 09:05 local is 08:05 UTC after 25 October', () => {
    const onTime = computePunctuality([session('2026-10-26T08:05:00Z', null)], punctualityOptions());
    const late = computePunctuality([session('2026-10-26T08:06:00Z', null)], punctualityOptions());
    expect(onTime.days[0].punctual).toBe(true);
    expect(late.days[0].punctual).toBe(false);
  });

  it('counts a session spanning midnight for its clock-in day only', () => {
    const result = computePunctuality(
      [
        session('2026-10-05T20:00:00Z', '2026-10-06T00:00:00Z'), // 22:00 → 02:00
        session('2026-10-06T07:00:00Z', '2026-10-06T15:00:00Z'), // 09:00
      ],
      punctualityOptions(),
    );
    expect(result.days.map((d) => [d.day, d.firstClockIn, d.punctual])).toEqual([
      ['2026-10-05', new Date('2026-10-05T20:00:00Z'), false],
      ['2026-10-06', new Date('2026-10-06T07:00:00Z'), true],
    ]);
  });

  it('counts the arrival of an anomaly session, unlike the hours summary', () => {
    const result = computePunctuality(
      [
        session('2026-10-05T07:00:00Z', '2026-10-06T06:30:00Z'), // forgotten, closed the next morning
        session('2026-10-06T06:30:00Z', null), // still open for days
      ],
      punctualityOptions(),
    );
    expect(result).toMatchObject({ workedDays: 2, punctualDays: 2, rate: 100 });
  });

  it('counts the arrival of a session still open', () => {
    const result = computePunctuality([session('2026-10-05T07:30:00Z', null)], punctualityOptions());
    expect(result).toMatchObject({ workedDays: 1, punctualDays: 0, rate: 0 });
  });

  it('only counts days with a clock-in in the denominator', () => {
    const result = computePunctuality(
      [session('2026-10-05T07:00:00Z', null), session('2026-10-07T07:30:00Z', null)],
      punctualityOptions(),
    );
    expect(result).toMatchObject({ workedDays: 2, punctualDays: 1, rate: 50 });
  });

  it('returns a null rate with no session', () => {
    expect(computePunctuality([], punctualityOptions())).toEqual({
      workedDays: 0,
      punctualDays: 0,
      rate: null,
      days: [],
    });
  });

  it('reads a custom start time and a zero tolerance', () => {
    const options = punctualityOptions({ workdayStartMinutes: 480, lateToleranceMinutes: 0 }); // 08:00
    const onTime = computePunctuality([session('2026-10-05T06:00:30Z', null)], options); // 08:00:30
    const late = computePunctuality([session('2026-10-05T06:01:00Z', null)], options); // 08:01
    expect(onTime.days[0].punctual).toBe(true);
    expect(late.days[0].punctual).toBe(false);
  });
});

describe('completeWeeks', () => {
  it('returns the ISO weeks entirely inside October 2026', () => {
    // 1 October is a Thursday, 31 October a Saturday
    expect(completeWeeks('2026-10-01', '2026-10-31', TZ)).toEqual([
      '2026-W41',
      '2026-W42',
      '2026-W43',
    ]);
  });

  it('keeps a period of exactly Monday to Sunday', () => {
    expect(completeWeeks('2026-10-05', '2026-10-11', TZ)).toEqual(['2026-W41']);
  });

  it('returns no week for a period shorter than 7 days', () => {
    expect(completeWeeks('2026-10-05', '2026-10-10', TZ)).toEqual([]);
  });

  it('returns no week for 7 days not starting on a Monday', () => {
    expect(completeWeeks('2026-10-06', '2026-10-12', TZ)).toEqual([]);
  });

  it('returns no week when from is after to', () => {
    expect(completeWeeks('2026-10-31', '2026-10-01', TZ)).toEqual([]);
  });

  it('uses local midnights across the switch to summer time', () => {
    // Week 13 of 2026 ends on Sunday 29 March, a 23-hour day
    expect(completeWeeks('2026-03-23', '2026-03-29', TZ)).toEqual(['2026-W13']);
  });

  it('uses local midnights across the switch to winter time', () => {
    // Week 43 of 2026 ends on Sunday 25 October, a 25-hour day
    expect(completeWeeks('2026-10-19', '2026-10-25', TZ)).toEqual(['2026-W43']);
  });

  it('leaves out a week not finished at endedBy', () => {
    // NOW is Tuesday 3 November, in week 45
    expect(completeWeeks('2026-11-02', '2026-11-08', TZ, NOW)).toEqual([]);
  });

  it('keeps a week ending exactly at endedBy', () => {
    // Monday 9 November 00:00 in Paris
    const endedBy = new Date('2026-11-08T23:00:00Z');
    expect(completeWeeks('2026-11-02', '2026-11-08', TZ, endedBy)).toEqual(['2026-W45']);
  });

  it('uses the ISO year at the turn of the year', () => {
    expect(completeWeeks('2026-12-28', '2027-01-03', TZ)).toEqual(['2026-W53']);
  });

  it('throws on an invalid date', () => {
    expect(() => completeWeeks('2026-13-01', '2026-10-31', TZ)).toThrow();
  });

  it('throws on an invalid timezone', () => {
    expect(() => completeWeeks('2026-10-01', '2026-10-31', 'Mars/Olympus')).toThrow();
  });

  it('gives the first ISO week of the next year to late December days', () => {
    expect(completeWeeks('2025-12-29', '2026-01-04', TZ)).toEqual(['2026-W01']);
  });
});

describe('computeOvertime', () => {
  it('counts the minutes beyond the weekly reference', () => {
    // 4 × 7 h + 9 h = 37 h in week 41
    const sessions = [...days(W41.slice(0, 4), 420), worked('2026-10-09T07:00:00Z', 540)];
    expect(computeOvertime(sessions, overtimeOptions())).toEqual({
      overtimeMinutes: 120,
      weeks: [
        { week: '2026-W41', workedMinutes: 2220, overtimeMinutes: 120 },
        { week: '2026-W42', workedMinutes: 0, overtimeMinutes: 0 },
        { week: '2026-W43', workedMinutes: 0, overtimeMinutes: 0 },
      ],
      skipped: [],
    });
  });

  it('returns 0 for a week at or below the reference', () => {
    const result = computeOvertime(days(W41, 420), overtimeOptions()); // exactly 35 h
    expect(result.overtimeMinutes).toBe(0);
    expect(result.weeks[0]).toEqual({ week: '2026-W41', workedMinutes: 2100, overtimeMinutes: 0 });
  });

  it('sums the weeks, a short week not offsetting a long one', () => {
    const sessions = [
      ...days(W41, 444), // 37 h → 120
      ...days(W42, 360), // 30 h → 0, not -300
      ...days(W43, 432), // 36 h → 60
    ];
    expect(computeOvertime(sessions, overtimeOptions()).overtimeMinutes).toBe(180);
  });

  it('ignores partial weeks at the edges of the period, without prorating', () => {
    const sessions = [
      ...days(['2026-10-01', '2026-10-02'], 720), // Thursday and Friday of week 40
      ...days(['2026-10-26', '2026-10-27', '2026-10-28', '2026-10-29', '2026-10-30'], 600), // week 44
    ];
    const result = computeOvertime(sessions, overtimeOptions());
    expect(result.overtimeMinutes).toBe(0);
    expect(result.weeks.map((w) => w.week)).toEqual(['2026-W41', '2026-W42', '2026-W43']);
  });

  it('returns null when the period holds no complete week', () => {
    const sessions = days(['2026-10-01', '2026-10-02'], 720);
    const result = computeOvertime(sessions, overtimeOptions({ to: '2026-10-04' }));
    expect(result).toEqual({ overtimeMinutes: null, weeks: [], skipped: [] });
  });

  it('leaves out the current week, not finished yet', () => {
    // NOW is Tuesday 3 November: 12 h on Monday does not count yet
    const result = computeOvertime(
      [worked('2026-11-02T07:00:00Z', 720)],
      overtimeOptions({ from: '2026-11-02', to: '2026-11-08' }),
    );
    expect(result).toEqual({ overtimeMinutes: null, weeks: [], skipped: [] });
  });

  it('skips a finished week whose open session became an anomaly', () => {
    // Open since Sunday 22:00, now Tuesday 13 October 14:00 in Paris: 40 h, a forgotten clock-out
    const now = new Date('2026-10-13T12:00:00Z');
    const sessions = [...days(W41, 480), session('2026-10-11T20:00:00Z', null)];
    const result = computeOvertime(sessions, overtimeOptions({ from: '2026-10-05', to: '2026-10-11', now }));
    expect(result).toEqual({
      overtimeMinutes: null,
      weeks: [],
      skipped: [{ week: '2026-W41', reason: 'anomaly' }],
    });
  });

  it('skips a finished week still containing an open session', () => {
    // Monday 12 October 01:00 in Paris, open since Sunday 22:00: 3 h, not an anomaly yet
    const now = new Date('2026-10-11T23:00:00Z');
    const sessions = [...days(W41, 480), session('2026-10-11T20:00:00Z', null)];
    const result = computeOvertime(sessions, overtimeOptions({ from: '2026-10-05', to: '2026-10-11', now }));
    expect(result).toEqual({
      overtimeMinutes: null,
      weeks: [],
      skipped: [{ week: '2026-W41', reason: 'open' }],
    });
  });

  it('skips a week holding a closed anomaly session, until a manager corrects it', () => {
    // 4 × 10 h, then Friday forgotten: 24 h. 40 h would look like 5 h of reliable overtime
    const sessions = [
      ...days(W41.slice(0, 4), 600),
      session('2026-10-09T07:00:00Z', '2026-10-10T07:00:00Z'),
      ...days(W42, 480),
    ];
    const result = computeOvertime(sessions, overtimeOptions({ to: '2026-10-18' }));
    expect(result).toEqual({
      overtimeMinutes: 300,
      weeks: [{ week: '2026-W42', workedMinutes: 2400, overtimeMinutes: 300 }],
      skipped: [{ week: '2026-W41', reason: 'anomaly' }],
    });
  });

  it('counts the week again once the anomaly is corrected', () => {
    const corrected = { ...session('2026-10-09T07:00:00Z', '2026-10-10T07:00:00Z'), correctedById: 'manager-1' };
    const sessions = [...days(W41.slice(0, 4), 600), corrected];
    const result = computeOvertime(sessions, overtimeOptions({ from: '2026-10-05', to: '2026-10-11' }));
    expect(result.skipped).toEqual([]);
    expect(result.weeks).toHaveLength(1);
  });

  it('keeps a Sunday-night session in its clock-in week', () => {
    const sessions = [
      ...days(W41, 420),
      session('2026-10-11T20:00:00Z', '2026-10-12T00:00:00Z'), // Sunday 22:00 → Monday 02:00
    ];
    const result = computeOvertime(sessions, overtimeOptions());
    expect(result.weeks.slice(0, 2)).toEqual([
      { week: '2026-W41', workedMinutes: 2340, overtimeMinutes: 240 },
      { week: '2026-W42', workedMinutes: 0, overtimeMinutes: 0 },
    ]);
  });

  it('counts real durations in the week of the switch to winter time', () => {
    const sessions = [
      ...days(W43, 420),
      session('2026-10-24T22:00:00Z', '2026-10-25T05:00:00Z'), // 00:00 → 06:00 local = 7 h
    ];
    const result = computeOvertime(sessions, overtimeOptions({ from: '2026-10-19', to: '2026-10-25' }));
    expect(result).toEqual({
      overtimeMinutes: 420,
      weeks: [{ week: '2026-W43', workedMinutes: 2520, overtimeMinutes: 420 }],
      skipped: [],
    });
  });

  it('counts real durations in the week of the switch to summer time', () => {
    const sessions = [
      ...days(['2026-03-23', '2026-03-24', '2026-03-25', '2026-03-26', '2026-03-27'], 420),
      session('2026-03-28T23:00:00Z', '2026-03-29T05:00:00Z'), // 00:00 → 07:00 local = 6 h
    ];
    const result = computeOvertime(sessions, overtimeOptions({ from: '2026-03-23', to: '2026-03-29' }));
    expect(result).toEqual({
      overtimeMinutes: 360,
      weeks: [{ week: '2026-W13', workedMinutes: 2460, overtimeMinutes: 360 }],
      skipped: [],
    });
  });

  it('returns 0 for a complete week without any session', () => {
    expect(computeOvertime([], overtimeOptions({ from: '2026-10-05', to: '2026-10-11' }))).toEqual({
      overtimeMinutes: 0,
      weeks: [{ week: '2026-W41', workedMinutes: 0, overtimeMinutes: 0 }],
      skipped: [],
    });
  });

  it('reads a custom weekly reference', () => {
    // 40 h against 37.5 h
    const result = computeOvertime(days(W41, 480), overtimeOptions({ weeklyReferenceMinutes: 2250 }));
    expect(result.overtimeMinutes).toBe(150);
  });
});

describe('aggregatePunctuality', () => {
  it('recomputes the rate from summed days, not from averaged rates', () => {
    // 10 / 11 = 90.9 %, while the average of 100 % and 90 % would be 95 %
    expect(
      aggregatePunctuality([
        { workedDays: 1, punctualDays: 1 },
        { workedDays: 10, punctualDays: 9 },
      ]),
    ).toEqual({ workedDays: 11, punctualDays: 10, rate: 90.9 });
  });

  it('returns a null rate when nobody worked', () => {
    expect(aggregatePunctuality([{ workedDays: 0, punctualDays: 0 }])).toEqual({
      workedDays: 0,
      punctualDays: 0,
      rate: null,
    });
    expect(aggregatePunctuality([]).rate).toBeNull();
  });
});

describe('aggregateOvertime', () => {
  it('sums the users, ignoring those without a value', () => {
    const items = [{ overtimeMinutes: 120 }, { overtimeMinutes: null }, { overtimeMinutes: 0 }];
    expect(aggregateOvertime(items)).toBe(120);
  });

  it('returns null when no user has a value', () => {
    expect(aggregateOvertime([{ overtimeMinutes: null }, { overtimeMinutes: null }])).toBeNull();
    expect(aggregateOvertime([])).toBeNull();
  });
});

const periodOptions = (overrides: Partial<PeriodOptions> = {}): PeriodOptions => ({
  from: '2026-10-01',
  to: '2026-10-31',
  timezone: TZ,
  now: NOW,
  anomalyThresholdHours: 14,
  ...overrides,
});

describe('finishedDayTotals', () => {
  it('leaves out a day mixing a normal session and an anomaly', () => {
    const sessions = [
      worked('2026-10-05T06:00:00Z', 240),
      session('2026-10-05T11:00:00Z', '2026-10-06T05:00:00Z'),
      worked('2026-10-06T07:00:00Z', 480),
    ];
    expect(finishedDayTotals(sessions, periodOptions())).toEqual([{ day: '2026-10-06', workedMinutes: 480, breakSkipped: false }]);
  });

  it('returns the minutes of each worked day', () => {
    const sessions = [
      worked('2026-10-05T07:00:00Z', 240),
      worked('2026-10-05T12:00:00Z', 210),
      worked('2026-10-06T07:00:00Z', 480),
    ];
    expect(finishedDayTotals(sessions, periodOptions())).toEqual([
      { day: '2026-10-05', workedMinutes: 450, breakSkipped: false },
      { day: '2026-10-06', workedMinutes: 480, breakSkipped: false },
    ]);
  });

  it('leaves out a day still containing an open session', () => {
    // Monday 5 October 22:00 in Paris: open since 18:00, not an anomaly yet
    const now = new Date('2026-10-05T20:00:00Z');
    const sessions = [worked('2026-10-05T06:00:00Z', 240), session('2026-10-05T16:00:00Z', null)];
    expect(finishedDayTotals(sessions, periodOptions({ now }))).toEqual([]);
  });

  it('leaves out today, even with closed sessions only', () => {
    // NOW is Tuesday 3 November 13:00 in Paris
    const sessions = [worked('2026-11-02T07:00:00Z', 480), worked('2026-11-03T07:00:00Z', 240)];
    const options = periodOptions({ from: '2026-11-01', to: '2026-11-30' });
    expect(finishedDayTotals(sessions, options)).toEqual([{ day: '2026-11-02', workedMinutes: 480, breakSkipped: false }]);
  });

  it('uses the local day for today', () => {
    // Monday 2 November 00:30 in Paris, still Sunday in UTC: Sunday is over
    const now = new Date('2026-11-01T23:30:00Z');
    const sessions = [worked('2026-11-01T21:00:00Z', 20)]; // Sunday 22:00 local
    expect(finishedDayTotals(sessions, periodOptions({ from: '2026-11-01', to: '2026-11-30', now }))).toEqual([
      { day: '2026-11-01', workedMinutes: 20, breakSkipped: false },
    ]);
  });

  it('leaves out a day with only an anomaly session', () => {
    const sessions = [session('2026-10-05T07:00:00Z', '2026-10-06T06:00:00Z'), worked('2026-10-06T07:00:00Z', 480)];
    expect(finishedDayTotals(sessions, periodOptions())).toEqual([{ day: '2026-10-06', workedMinutes: 480, breakSkipped: false }]);
  });

  it('keeps only the days of [from, to]', () => {
    const sessions = [worked('2026-09-30T07:00:00Z', 60), worked('2026-10-01T07:00:00Z', 120)];
    expect(finishedDayTotals(sessions, periodOptions({ to: '2026-10-01' }))).toEqual([
      { day: '2026-10-01', workedMinutes: 120, breakSkipped: false },
    ]);
  });
});

describe('finishedWeekTotals', () => {
  it('counts a complete week without any clock as 0', () => {
    expect(finishedWeekTotals(days(W41, 420), periodOptions())).toEqual({
      weeks: [
        { week: '2026-W41', workedMinutes: 2100 },
        { week: '2026-W42', workedMinutes: 0 },
        { week: '2026-W43', workedMinutes: 0 },
      ],
      skipped: [],
    });
  });

  it('skips the same weeks as computeOvertime', () => {
    const sessions = [
      ...days(W41.slice(0, 4), 600),
      session('2026-10-09T07:00:00Z', '2026-10-10T07:00:00Z'), // anomaly
      ...days(W42, 480),
    ];
    const weeks = finishedWeekTotals(sessions, periodOptions());
    const overtime = computeOvertime(sessions, overtimeOptions());
    expect(weeks.skipped).toEqual([{ week: '2026-W41', reason: 'anomaly' }]);
    expect(weeks.skipped).toEqual(overtime.skipped);
    expect(weeks.weeks.map((w) => w.week)).toEqual(overtime.weeks.map((w) => w.week));
  });
});

describe('averageMinutes', () => {
  it('rounds to the nearest minute', () => {
    expect(averageMinutes(1001, 2)).toBe(501); // 500.5
    expect(averageMinutes(1000, 3)).toBe(333);
    expect(averageMinutes(2000, 3)).toBe(667);
  });

  it('returns null when nothing was counted', () => {
    expect(averageMinutes(0, 0)).toBeNull();
  });
});

describe('computeTeamAverages', () => {
  const member = (userId: string, sessions: ClockSession[]): TeamMemberSessions => ({
    userId,
    firstName: `First ${userId}`,
    lastName: `Last ${userId}`,
    sessions,
  });

  it('averages each member over their finished worked days and counted weeks', () => {
    const result = computeTeamAverages([member('a', days(W41, 420))], periodOptions());
    expect(result).toEqual({
      averageDailyMinutes: 420,
      // W41 2100, W42 0, W43 0
      averageWeeklyMinutes: 700,
      members: [
        {
          userId: 'a',
          firstName: 'First a',
          lastName: 'Last a',
          averageDailyMinutes: 420,
          averageWeeklyMinutes: 700,
          daysWithoutBreak: 0,
        },
      ],
    });
  });

  it('counts the finished days declared without break', () => {
    const sessions = days(W41, 480).map((s, i) => ({ ...s, breakMinutes: 60, breakSkipped: i < 2 }));
    const result = computeTeamAverages([member('a', sessions)], periodOptions());
    // 2 days of 480, 3 of 420
    expect(result.members[0]).toMatchObject({ daysWithoutBreak: 2, averageDailyMinutes: 444 });
  });

  it('pools the days of every member, unlike an average of averages', () => {
    // a: 5 days of 480; b: 1 day of 240. Average of averages would be 360
    const options = periodOptions({ from: '2026-10-05', to: '2026-10-11' });
    const result = computeTeamAverages(
      [member('a', days(W41, 480)), member('b', days(['2026-10-05'], 240))],
      options,
    );
    expect(result.averageDailyMinutes).toBe(440); // 2640 / 6
    expect(result.members.map((m) => m.averageDailyMinutes)).toEqual([480, 240]);
  });

  it('gives no weekly average to a member without any worked day, and leaves them out of the team', () => {
    const b = [...days(W41, 420), ...days(W42, 420)];
    const result = computeTeamAverages([member('a', []), member('b', b)], periodOptions({ to: '2026-10-18' }));
    expect(result.members[0]).toMatchObject({ averageDailyMinutes: null, averageWeeklyMinutes: null });
    // 4200 / 2, not 4200 / 4 with two empty weeks for a
    expect(result.averageWeeklyMinutes).toBe(2100);
  });

  it('does not count the weeks starting before the account was created', () => {
    // Created Wednesday 7 October: W41 is partial for b, only W42 counts
    const b = { ...member('b', days(W42, 420)), createdAt: new Date('2026-10-07T08:00:00Z') };
    const a = [...days(W41, 420), ...days(W42, 420)];
    const result = computeTeamAverages([member('a', a), b], periodOptions({ to: '2026-10-18' }));
    expect(result.members.map((m) => m.averageWeeklyMinutes)).toEqual([2100, 2100]);
    // 6300 / 3 weeks, not 6300 / 4 with an empty W41 for b
    expect(result.averageWeeklyMinutes).toBe(2100);
  });

  it('counts the week of an account created during its Monday', () => {
    // Monday 5 October 09:00 in Paris, the first morning
    const b = { ...member('b', days(W41, 420)), createdAt: new Date('2026-10-05T07:00:00Z') };
    const result = computeTeamAverages([b], periodOptions({ to: '2026-10-11' }));
    expect(result.members[0].averageWeeklyMinutes).toBe(2100);
  });

  it('does not count the week of an account created on its Sunday evening', () => {
    // Sunday 11 October 23:30 in Paris: W41 started before the creation day
    const b = { ...member('b', days(W42, 420)), createdAt: new Date('2026-10-11T21:30:00Z') };
    const result = computeTeamAverages([b], periodOptions({ to: '2026-10-18' }));
    expect(result.members[0].averageWeeklyMinutes).toBe(2100);
  });

  it('pools the counted weeks of every member', () => {
    // a: W41 skipped (anomaly), W42 2400; b: W41 2100, W42 2100
    const a = [
      ...days(W41.slice(0, 4), 600),
      session('2026-10-09T07:00:00Z', '2026-10-10T07:00:00Z'),
      ...days(W42, 480),
    ];
    const b = [...days(W41, 420), ...days(W42, 420)];
    const result = computeTeamAverages([member('a', a), member('b', b)], periodOptions({ to: '2026-10-18' }));
    expect(result.members.map((m) => m.averageWeeklyMinutes)).toEqual([2400, 2100]);
    // 6600 / 3, not (2400 + 2100) / 2 = 2250
    expect(result.averageWeeklyMinutes).toBe(2200);
  });

  it('ignores partial weeks at the edges of the period', () => {
    // Thursday 1 and Friday 2 October belong to week 40, cut by from
    const result = computeTeamAverages(
      [member('a', days(['2026-10-01', '2026-10-02'], 600))],
      periodOptions({ to: '2026-10-11' }),
    );
    expect(result.members[0]).toMatchObject({ averageDailyMinutes: 600, averageWeeklyMinutes: 0 }); // W41 only, empty
  });

  it('leaves out the current week and today', () => {
    // NOW is Tuesday 3 November: Monday counts as a day, week 45 is not finished
    const result = computeTeamAverages(
      [member('a', [worked('2026-11-02T07:00:00Z', 480), worked('2026-11-03T07:00:00Z', 120)])],
      periodOptions({ from: '2026-11-02', to: '2026-11-08' }),
    );
    expect(result).toMatchObject({ averageDailyMinutes: 480, averageWeeklyMinutes: null });
  });

  it('skips a finished week still containing an open session, for days and weeks', () => {
    // Monday 12 October 01:00 in Paris, open since Sunday 22:00
    const now = new Date('2026-10-11T23:00:00Z');
    const sessions = [...days(W41, 480), session('2026-10-11T20:00:00Z', null)];
    const result = computeTeamAverages(
      [member('a', sessions)],
      periodOptions({ from: '2026-10-05', to: '2026-10-11', now }),
    );
    expect(result).toMatchObject({ averageDailyMinutes: 480, averageWeeklyMinutes: null });
  });

  it('counts real durations across the switch to winter time', () => {
    // Sunday 25 October 00:00 -> 06:00 local is 7 hours
    const result = computeTeamAverages(
      [member('a', [session('2026-10-24T22:00:00Z', '2026-10-25T05:00:00Z')])],
      periodOptions({ from: '2026-10-19', to: '2026-10-25' }),
    );
    expect(result).toMatchObject({ averageDailyMinutes: 420, averageWeeklyMinutes: 420 });
  });

  it('rounds the averages to whole minutes', () => {
    const sessions = [worked('2026-10-05T07:00:00Z', 400), worked('2026-10-06T07:00:00Z', 401)];
    const result = computeTeamAverages([member('a', sessions)], periodOptions({ to: '2026-10-07' }));
    expect(result.averageDailyMinutes).toBe(401); // 400.5
  });

  it('keeps a member without data, with null averages', () => {
    // No complete week before 7 October
    const result = computeTeamAverages(
      [member('a', days(['2026-10-05'], 480)), member('b', [])],
      periodOptions({ to: '2026-10-07' }),
    );
    expect(result.members[1]).toEqual({
      userId: 'b',
      firstName: 'First b',
      lastName: 'Last b',
      averageDailyMinutes: null,
      averageWeeklyMinutes: null,
      daysWithoutBreak: 0,
    });
    expect(result.averageDailyMinutes).toBe(480);
  });

  it('keeps the order of the members it receives', () => {
    const result = computeTeamAverages([member('z', []), member('a', [])], periodOptions());
    expect(result.members.map((m) => m.userId)).toEqual(['z', 'a']);
  });

  it('returns nulls for an empty team', () => {
    expect(computeTeamAverages([], periodOptions())).toEqual({
      averageDailyMinutes: null,
      averageWeeklyMinutes: null,
      members: [],
    });
  });
});

describe('computeOvertime: account creation', () => {
  // Only W41 and W42 are complete in this period
  const options = (createdAt: string) =>
    overtimeOptions({ from: '2026-10-05', to: '2026-10-18', createdAt: new Date(createdAt) });

  it('counts the week of an account created on its Monday at 9:00', () => {
    // Monday 5 October 09:00 in Paris; 2 × 37 h
    const sessions = [...days(W41, 444), ...days(W42, 444)];
    const result = computeOvertime(sessions, options('2026-10-05T07:00:00Z'));
    expect(result.weeks.map(w => w.week)).toEqual(['2026-W41', '2026-W42']);
    expect(result.overtimeMinutes).toBe(240);
  });

  it('does not count the week of an account created on a Wednesday', () => {
    const sessions = [...days(W41.slice(2), 600), ...days(W42, 444)];
    const result = computeOvertime(sessions, options('2026-10-07T08:00:00Z'));
    expect(result.weeks.map(w => w.week)).toEqual(['2026-W42']);
    expect(result.overtimeMinutes).toBe(120);
  });

  it('does not report as skipped an anomaly week before the creation day', () => {
    // 24 h session on Tuesday 6 October: anomaly, but W41 is before the account anyway
    const sessions = [session('2026-10-06T07:00:00Z', '2026-10-07T07:00:00Z'), ...days(W42, 420)];
    const result = computeOvertime(sessions, options('2026-10-07T08:00:00Z'));
    expect(result.skipped).toEqual([]);
    expect(result.weeks.map(w => w.week)).toEqual(['2026-W42']);
  });

  it('returns null when no week is left after the creation day', () => {
    const sessions = days(W42.slice(2), 600);
    const result = computeOvertime(sessions, options('2026-10-14T08:00:00Z'));
    expect(result).toEqual({ overtimeMinutes: null, weeks: [], skipped: [] });
  });
});

describe('computeReport', () => {
  const OLD = new Date('2026-01-01T00:00:00Z');
  const options = (overrides: Partial<ReportOptions> = {}): ReportOptions => ({
    ...overtimeOptions({ from: '2026-10-05', to: '2026-10-11' }),
    workdayStartMinutes: 540,
    lateToleranceMinutes: 5,
    ...overrides,
  });
  // 07:00 UTC is 09:00 in Paris: on time; 08:00 UTC is late
  const onTime = (dates: string[], minutes: number) => days(dates, minutes);
  const late = (dates: string[], minutes: number) => dates.map(d => worked(`${d}T08:00:00Z`, minutes));

  it('counts an employee of two teams once globally and once in each team', () => {
    const employees = [
      { userId: 'a', createdAt: OLD, sessions: onTime(W41, 480) }, // 5/5 on time, 300 overtime
      { userId: 'b', createdAt: OLD, sessions: late(W41, 420) }, // 0/5, no overtime
    ];
    const teams = [
      { teamId: 't1', name: 'Support', memberIds: ['a', 'b'] },
      { teamId: 't2', name: 'Ventes', memberIds: ['a'] },
    ];
    expect(computeReport(teams, employees, options())).toEqual({
      employees: 2,
      punctualityRate: 50,
      overtimeMinutes: 300,
      byTeam: [
        { teamId: 't1', name: 'Support', punctualityRate: 50, overtimeMinutes: 300 },
        { teamId: 't2', name: 'Ventes', punctualityRate: 100, overtimeMinutes: 300 },
      ],
    });
  });

  it('computes the rate from summed days, not an average of rates', () => {
    const employees = [
      { userId: 'a', createdAt: OLD, sessions: onTime(W41, 420) }, // 5/5
      { userId: 'b', createdAt: OLD, sessions: late(['2026-10-05'], 420) }, // 0/1
    ];
    const report = computeReport([], employees, options());
    // 5 / 6 = 83.3, not (100 + 0) / 2
    expect(report.punctualityRate).toBe(83.3);
    expect(report.byTeam).toEqual([]);
  });

  it('skips the weeks before the account creation in the overtime', () => {
    const employees = [
      { userId: 'a', createdAt: new Date('2026-10-07T08:00:00Z'), sessions: onTime(W41.slice(2), 900) },
    ];
    const report = computeReport([{ teamId: 't1', name: 'Support', memberIds: ['a'] }], employees, options());
    expect(report.overtimeMinutes).toBeNull();
    expect(report.punctualityRate).toBe(100);
  });

  it('returns null values when there is nothing to measure', () => {
    const teams = [{ teamId: 't1', name: 'Vide', memberIds: [] }];
    // Period still running: no finished week, no worked day
    expect(computeReport(teams, [], options({ now: new Date('2026-10-07T12:00:00Z') }))).toEqual({
      employees: 0,
      punctualityRate: null,
      overtimeMinutes: null,
      byTeam: [{ teamId: 't1', name: 'Vide', punctualityRate: null, overtimeMinutes: null }],
    });
  });
});

describe('days off', () => {
  const week41 = { from: '2026-10-05', to: '2026-10-11' };

  it('counts Monday to Friday only', () => {
    expect(weekDaysOff('2026-W41', TZ, new Set([...W41, '2026-10-10', '2026-10-11']))).toBe(5);
    expect(weekDaysOff('2026-W41', TZ, new Set(['2026-10-10', '2026-10-12']))).toBe(0);
    expect(weekDaysOff('2026-W41', TZ)).toBe(0);
  });

  it('finds every day of a week with a DST change', () => {
    // Clocks go back on Sunday 25 October 2026, forward on Sunday 29 March
    expect(weekDaysOff('2026-W43', TZ, new Set(W43))).toBe(5);
    expect(weekDaysOff('2026-W13', TZ, new Set(['2026-03-23', '2026-03-27']))).toBe(2);
  });

  it('leaves a full week of leave out of the overtime', () => {
    const result = computeOvertime(
      days(W41, 480),
      overtimeOptions({ from: '2026-10-05', to: '2026-10-18', leaveDays: new Set(W42) })
    );
    expect(result.weeks.map(w => w.week)).toEqual(['2026-W41']);
    expect(result.skipped).toEqual([{ week: '2026-W42', reason: 'leave' }]);
  });

  it('prorates the weekly reference on a partial week', () => {
    // 4 days of 8 h against 28 h, not 35 h
    const result = computeOvertime(
      days(W41.slice(0, 4), 480),
      overtimeOptions({ ...week41, leaveDays: new Set([W41[4]]) })
    );
    expect(result.overtimeMinutes).toBe(4 * 480 - 1680);
  });

  it('counts hours worked during a full week of leave as overtime, not in the weekly average', () => {
    const leaveDays = new Set(W41);
    const sessions = days(W41.slice(0, 2), 480);
    expect(computeOvertime(sessions, overtimeOptions({ ...week41, leaveDays })).overtimeMinutes).toBe(960);

    const member = { userId: 'a', firstName: 'A', lastName: 'A', sessions, leaveDays };
    expect(computeTeamAverages([member], overtimeOptions(week41)).averageWeeklyMinutes).toBeNull();
  });

  it('answers null when the whole period is on leave', () => {
    const result = computeOvertime([], overtimeOptions({ ...week41, leaveDays: new Set(W41) }));
    expect(result.overtimeMinutes).toBeNull();
  });

  it('keeps full and partial leave weeks out of the weekly average, not the daily one', () => {
    const person = { userId: 'a', firstName: 'A', lastName: 'A' };
    const sessions = [...days(W41, 420), ...days(W43.slice(0, 3), 300)];
    const options = { ...overtimeOptions({ from: '2026-10-05', to: '2026-10-25' }) };
    const leaveDays = new Set([...W42, W43[3], W43[4]]);

    const without = computeTeamAverages([{ ...person, sessions }], options);
    const result = computeTeamAverages([{ ...person, sessions, leaveDays }], options);

    expect(without.averageWeeklyMinutes).toBe(1000); // (2100 + 0 + 900) / 3
    expect(result.averageWeeklyMinutes).toBe(2100);
    expect(result.averageDailyMinutes).toBe(without.averageDailyMinutes);
  });

  it('prorates a week with a public holiday, worked or not', () => {
    // Friday 1 May 2026: 28 h expected
    expect(weekDaysOff('2026-W18', TZ)).toBe(1);
    const week18 = overtimeOptions({ from: '2026-04-27', to: '2026-05-03' });
    const W18 = ['2026-04-27', '2026-04-28', '2026-04-29', '2026-04-30', '2026-05-01'];
    expect(computeOvertime(days(W18.slice(0, 4), 420), week18).overtimeMinutes).toBe(0);
    expect(computeOvertime(days(W18, 420), week18).overtimeMinutes).toBe(420);
  });

  it('counts a public holiday inside a leave once', () => {
    expect(weekDaysOff('2026-W18', TZ, new Set(['2026-04-30', '2026-05-01']))).toBe(2);
  });
});

describe('automatic break', () => {
  const withBreak = (dates: string[], minutes: number) =>
    days(dates, minutes).map(s => ({ ...s, breakMinutes: 60 }));

  it('comes off the overtime and both averages', () => {
    const sessions = withBreak(W41, 480);
    const week41 = overtimeOptions({ from: '2026-10-05', to: '2026-10-11' });
    expect(computeOvertime(sessions, week41).overtimeMinutes).toBe(0);
    const averages = computeTeamAverages([{ userId: 'a', firstName: 'A', lastName: 'A', sessions }], week41);
    expect(averages).toMatchObject({ averageDailyMinutes: 420, averageWeeklyMinutes: 2100 });
  });
});
