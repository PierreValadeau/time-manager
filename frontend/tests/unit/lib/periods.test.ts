import { describe, expect, it } from 'vitest';
import { appDay, daysBetween, isPeriodPreset, lastDays, parseDay, presetLabel, rangeFor, weekRange } from '../../../src/lib/periods';

// DST cases, in Europe/Paris (see tests/setup.ts)
const at = (day: string, hours = 12) => {
  const date = parseDay(day);
  date.setHours(hours);
  return date;
};

describe('weekRange', () => {
  it.each(['2026-11-16', '2026-11-18', '2026-11-22'])('runs Monday to Sunday from %s', (day) => {
    expect(weekRange(at(day))).toEqual({ from: '2026-11-16', to: '2026-11-22' });
  });

  it('spans the end of a month and a year', () => {
    expect(weekRange(at('2026-12-31'))).toEqual({ from: '2026-12-28', to: '2027-01-03' });
  });

  it('keeps the right days around midnight', () => {
    expect(weekRange(at('2026-11-22', 23))).toEqual({ from: '2026-11-16', to: '2026-11-22' });
    expect(weekRange(at('2026-11-23', 0))).toEqual({ from: '2026-11-23', to: '2026-11-29' });
  });

  it('is not shifted by the switch to winter time (25 October 2026)', () => {
    expect(weekRange(at('2026-10-25', 23))).toEqual({ from: '2026-10-19', to: '2026-10-25' });
    expect(weekRange(at('2026-10-26', 0))).toEqual({ from: '2026-10-26', to: '2026-11-01' });
  });
});

describe('rangeFor', () => {
  const now = at('2026-11-18');

  it('gives this week and the previous one', () => {
    expect(rangeFor('this-week', now)).toEqual({ from: '2026-11-16', to: '2026-11-22' });
    expect(rangeFor('last-week', now)).toEqual({ from: '2026-11-09', to: '2026-11-15' });
  });

  it('gives the whole month, up to its last day', () => {
    expect(rangeFor('this-month', now)).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(rangeFor('this-month', at('2026-01-31'))).toEqual({ from: '2026-01-01', to: '2026-01-31' });
    expect(rangeFor('this-month', at('2026-02-10'))).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(rangeFor('this-month', at('2028-02-10'))).toEqual({ from: '2028-02-01', to: '2028-02-29' });
  });

  it('gives 30 days ending today, both included', () => {
    const range = rangeFor('last-30-days', now);
    expect(range).toEqual({ from: '2026-10-20', to: '2026-11-18' });
    expect(daysBetween(range.from, range.to)).toHaveLength(30);
  });
});

describe('lastDays', () => {
  it('counts back from today, both bounds included, across the DST change', () => {
    const range = lastDays(at('2026-11-18', 0), 90);
    expect(range).toEqual({ from: '2026-08-21', to: '2026-11-18' });
    expect(daysBetween(range.from, range.to)).toHaveLength(90);
  });
});

describe('daysBetween', () => {
  it('lists every day, both bounds included', () => {
    expect(daysBetween('2026-11-16', '2026-11-18')).toEqual(['2026-11-16', '2026-11-17', '2026-11-18']);
    expect(daysBetween('2026-11-16', '2026-11-16')).toEqual(['2026-11-16']);
  });

  it('neither skips nor repeats a day across the DST changes', () => {
    expect(daysBetween('2026-10-24', '2026-10-27')).toEqual(['2026-10-24', '2026-10-25', '2026-10-26', '2026-10-27']);
    expect(daysBetween('2026-03-28', '2026-03-30')).toEqual(['2026-03-28', '2026-03-29', '2026-03-30']);
  });

  it('crosses months and leap days', () => {
    expect(daysBetween('2028-02-28', '2028-03-01')).toEqual(['2028-02-28', '2028-02-29', '2028-03-01']);
  });

  it('is empty when the range is reversed', () => {
    expect(daysBetween('2026-11-18', '2026-11-16')).toEqual([]);
  });
});

describe('appDay', () => {
  it('reads the day in Europe/Paris, whatever the browser zone', () => {
    const previous = process.env.TZ;
    process.env.TZ = 'America/Toronto';
    try {
      // 20:00 on the 17th in Toronto is 02:00 on the 18th in Paris
      const date = new Date('2026-11-18T01:00:00Z');
      expect(date.getDate()).toBe(17);
      expect(appDay(date)).toBe('2026-11-18');
    } finally {
      process.env.TZ = previous;
    }
  });
});

describe('isPeriodPreset', () => {
  it('accepts only the known presets', () => {
    expect(isPeriodPreset('this-month')).toBe(true);
    expect(isPeriodPreset('last-year')).toBe(false);
    expect(isPeriodPreset(null)).toBe(false);
  });
});

describe('presetLabel', () => {
  it('gives the label in lower case, to read inside a sentence', () => {
    expect(presetLabel('last-week')).toBe('semaine dernière');
    expect(presetLabel('last-30-days')).toBe('30 derniers jours');
  });
});
