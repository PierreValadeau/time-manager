import { describe, expect, it } from 'vitest';
import { isPublicHoliday } from '../../../src/lib/holidays';

const holidaysOf = (year: number) => {
  const days: string[] = [];
  for (let date = new Date(Date.UTC(year, 0, 1)); date.getUTCFullYear() === year; date.setUTCDate(date.getUTCDate() + 1)) {
    const day = date.toISOString().slice(0, 10);
    if (isPublicHoliday(day)) days.push(day);
  }
  return days;
};

describe('isPublicHoliday', () => {
  it('knows the 11 French public holidays of 2026', () => {
    expect(holidaysOf(2026)).toEqual([
      '2026-01-01',
      '2026-04-06', // Easter Monday
      '2026-05-01',
      '2026-05-08',
      '2026-05-14', // Ascension Day
      '2026-05-25', // Whit Monday
      '2026-07-14',
      '2026-08-15',
      '2026-11-01',
      '2026-11-11',
      '2026-12-25',
    ]);
  });

  it.each(['2024-04-01', '2025-04-21', '2027-03-29', '2028-04-17', '2038-04-26'])(
    'finds Easter Monday %s',
    day => expect(isPublicHoliday(day)).toBe(true)
  );
});
