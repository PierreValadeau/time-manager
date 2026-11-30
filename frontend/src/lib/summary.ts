import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api } from './api';
import { MY_CLOCKS_KEY, type Paginated, type Session } from './clocks';

export type PeriodSummary = {
  period: string;
  workedMinutes: number;
  firstClockIn: string;
  lastClockOut: string | null;
  sessions: number;
  status: 'open' | 'closed';
};

export type HoursSummary = {
  from: string;
  to: string;
  totalMinutes: number;
  periods: PeriodSummary[];
};

export type DayRow = {
  day: string;
  workedMinutes: number;
  firstClockIn: string | null;
  lastClockOut: string | null;
  sessions: number;
  status: PeriodSummary['status'] | null;
};

const OPEN_REFRESH_MS = 60_000;

// Under MY_CLOCKS_KEY: clocking from the home page refreshes it
export function useHoursSummary(from: string, to: string) {
  return useQuery({
    queryKey: [...MY_CLOCKS_KEY, 'summary', from, to],
    queryFn: () =>
      api.get<HoursSummary>(`/users/me/clocks/summary?from=${from}&to=${to}&groupBy=day`),
    refetchInterval: query => refreshWhileOpen(query.state.data),
    placeholderData: keepPreviousData,
  });
}

export function refreshWhileOpen(data?: HoursSummary): number | false {
  return data?.periods.some(period => period.status === 'open') ? OPEN_REFRESH_MS : false;
}

// Only meta.total is read
export function useAnomalyCount(from: string, to: string) {
  return useQuery({
    queryKey: [...MY_CLOCKS_KEY, 'anomalies', from, to],
    queryFn: () =>
      api.get<Paginated<Session>>(`/users/me/clocks?status=anomaly&from=${from}&to=${to}&limit=1`),
    select: page => page.meta.total,
  });
}

export function fillDays(
  summary: Pick<HoursSummary, 'periods'>,
  days: readonly string[]
): DayRow[] {
  const byDay = new Map(summary.periods.map(period => [period.period, period]));
  return days.map(day => {
    const period = byDay.get(day);
    if (!period)
      return {
        day,
        workedMinutes: 0,
        firstClockIn: null,
        lastClockOut: null,
        sessions: 0,
        status: null,
      };
    const { workedMinutes, firstClockIn, lastClockOut, sessions, status } = period;
    return { day, workedMinutes, firstClockIn, lastClockOut, sessions, status };
  });
}

export function pauseMinutes(row: DayRow): number | null {
  if (row.status !== 'closed' || row.sessions < 2 || !row.firstClockIn || !row.lastClockOut)
    return null;
  const spanMinutes =
    (new Date(row.lastClockOut).getTime() - new Date(row.firstClockIn).getTime()) / 60_000;
  // workedMinutes is floored per session: round the span too
  return Math.max(0, Math.round(spanMinutes) - row.workedMinutes);
}
