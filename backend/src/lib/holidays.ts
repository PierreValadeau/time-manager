const DAY_MS = 86_400_000;

// Metropolitan France: month-day of the fixed public holidays
const FIXED = ['01-01', '05-01', '05-08', '07-14', '08-15', '11-01', '11-11', '12-25'];
// Easter Monday, Ascension Day, Whit Monday, in days after Easter Sunday
const AFTER_EASTER = [1, 39, 50];

// Gregorian Easter Sunday (Meeus/Jones/Butcher), as UTC midnight
function easterSunday(year: number): number {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const g = Math.floor((8 * b + 13) / 25);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return Date.UTC(year, Math.floor(n / 31) - 1, (n % 31) + 1);
}

const byYear = new Map<number, Set<string>>();

function holidaysOf(year: number): Set<string> {
  let days = byYear.get(year);
  if (!days) {
    const easter = easterSunday(year);
    days = new Set([
      ...FIXED.map(day => `${year}-${day}`),
      ...AFTER_EASTER.map(n => new Date(easter + n * DAY_MS).toISOString().slice(0, 10)),
    ]);
    byYear.set(year, days);
  }
  return days;
}

// day: local day (YYYY-MM-DD)
export const isPublicHoliday = (day: string): boolean =>
  holidaysOf(Number(day.slice(0, 4))).has(day);
