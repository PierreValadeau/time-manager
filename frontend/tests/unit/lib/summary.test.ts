import { describe, expect, it } from 'vitest';
import { fillDays, pauseMinutes, refreshWhileOpen, type DayRow, type PeriodSummary } from '../../../src/lib/summary';

const period = (overrides: Partial<PeriodSummary>): PeriodSummary => ({
  period: '2026-11-16',
  workedMinutes: 434,
  autoBreakMinutes: 0,
  breakSkipped: false,
  firstClockIn: '2026-11-16T07:47:00.000Z',
  lastClockOut: '2026-11-16T16:00:00.000Z',
  sessions: 2,
  status: 'closed',
  ...overrides,
});

const row = (overrides: Partial<DayRow>): DayRow => ({
  day: '2026-11-16',
  workedMinutes: 434,
  autoBreakMinutes: 0,
  breakSkipped: false,
  firstClockIn: '2026-11-16T07:47:00.000Z',
  lastClockOut: '2026-11-16T16:00:00.000Z',
  sessions: 2,
  status: 'closed',
  off: null,
  ...overrides,
});

describe('fillDays', () => {
  it('returns one row per day, in the order of the days, with empty days at zero', () => {
    const summary = { daysOff: [{ day: '2026-11-17', reason: 'leave' as const }], periods: [period({ period: '2026-11-18', status: 'open', lastClockOut: null }), period({})] };

    const rows = fillDays(summary, ['2026-11-16', '2026-11-17', '2026-11-18']);

    expect(rows.map((r) => [r.day, r.workedMinutes, r.status])).toEqual([
      ['2026-11-16', 434, 'closed'],
      ['2026-11-17', 0, null],
      ['2026-11-18', 434, 'open'],
    ]);
    expect(rows[1]).toEqual({
      day: '2026-11-17',
      workedMinutes: 0,
      autoBreakMinutes: 0,
      breakSkipped: false,
      firstClockIn: null,
      lastClockOut: null,
      sessions: 0,
      status: null,
      off: 'leave',
    });
  });

  it('ignores periods outside the days asked for', () => {
    expect(fillDays({ daysOff: [], periods: [period({ period: '2026-11-01' })] }, ['2026-11-16'])[0].sessions).toBe(0);
  });
});

describe('pauseMinutes', () => {
  it('is the time between the first clock-in and the last clock-out not worked', () => {
    // 07:47 → 16:00 is 493 minutes, 434 worked
    expect(pauseMinutes(row({}))).toBe(59);
  });

  it('is unknown with a single session', () => {
    expect(pauseMinutes(row({ sessions: 1 }))).toBeNull();
  });

  it('is unknown while a session runs', () => {
    expect(pauseMinutes(row({ status: 'open' }))).toBeNull();
  });

  it('is unknown on a day without clocks', () => {
    expect(pauseMinutes(row({ sessions: 0, status: null, firstClockIn: null, lastClockOut: null }))).toBeNull();
  });
});

describe('refreshWhileOpen', () => {
  const summary = (periods: PeriodSummary[]) => ({
    from: '2026-11-16',
    to: '2026-11-22',
    totalMinutes: 0,
    daysOff: [],
    periods,
  });

  it('refreshes every minute while a period is open', () => {
    expect(refreshWhileOpen(summary([period({}), period({ period: '2026-11-17', status: 'open' })]))).toBe(60_000);
  });

  it('stops once every period is closed, or without data', () => {
    expect(refreshWhileOpen(summary([period({})]))).toBe(false);
    expect(refreshWhileOpen(summary([]))).toBe(false);
    expect(refreshWhileOpen(undefined)).toBe(false);
  });
});
