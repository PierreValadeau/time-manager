import { localDay } from './time';

export type PeriodPreset = 'this-week' | 'last-week' | 'this-month' | 'last-30-days';

export const PERIOD_PRESETS: readonly { value: PeriodPreset; label: string }[] = [
  { value: 'this-week', label: 'Cette semaine' },
  { value: 'last-week', label: 'Semaine dernière' },
  { value: 'this-month', label: 'Ce mois-ci' },
  { value: 'last-30-days', label: '30 derniers jours' },
];

export const DEFAULT_PERIOD: PeriodPreset = 'this-week';

// Lower case, to read inside a sentence ("Heures affichées : cette semaine")
export function presetLabel(preset: PeriodPreset): string {
  return PERIOD_PRESETS.find(p => p.value === preset)!.label.toLowerCase();
}

export const ANOMALY_LOOKBACK_DAYS = 90;

// The backend groups days in APP_TIMEZONE, whatever the browser zone
const APP_TIMEZONE = 'Europe/Paris';
const appDayFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: APP_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function appDay(date: Date): string {
  const parts = Object.fromEntries(appDayFormat.formatToParts(date).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

// Local days (YYYY-MM-DD), both included
export type DateRange = { from: string; to: string };

export function isPeriodPreset(value: unknown): value is PeriodPreset {
  return PERIOD_PRESETS.some(preset => preset.value === value);
}

// new Date('YYYY-MM-DD') would be UTC midnight
export function parseDay(day: string): Date {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(year, month - 1, date);
}

// DST-safe: a day is not always 24 h
function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

export function weekRange(now: Date): DateRange {
  const monday = addDays(now, -((now.getDay() + 6) % 7));
  return { from: localDay(monday), to: localDay(addDays(monday, 6)) };
}

export function lastDays(now: Date, count: number): DateRange {
  return { from: localDay(addDays(now, 1 - count)), to: localDay(now) };
}

export function rangeFor(preset: PeriodPreset, now: Date): DateRange {
  switch (preset) {
    case 'this-week':
      return weekRange(now);
    case 'last-week':
      return weekRange(addDays(now, -7));
    case 'this-month':
      // Day 0 of the next month is the last day of this one
      return {
        from: localDay(new Date(now.getFullYear(), now.getMonth(), 1)),
        to: localDay(new Date(now.getFullYear(), now.getMonth() + 1, 0)),
      };
    case 'last-30-days':
      return lastDays(now, 30);
  }
}

// Both bounds included
export function daysBetween(from: string, to: string): string[] {
  const days: string[] = [];
  for (let date = parseDay(from); localDay(date) <= to; date = addDays(date, 1)) {
    days.push(localDay(date));
  }
  return days;
}
