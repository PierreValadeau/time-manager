import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { api } from './api';
import { MY_CLOCKS_KEY, type Paginated, type Session } from './clocks';

export type PeriodSummary = {
  period: string;
  workedMinutes: number;
  autoBreakMinutes: number;
  breakSkipped: boolean;
  firstClockIn: string;
  lastClockOut: string | null;
  sessions: number;
  status: 'open' | 'closed';
};

export type DayOff = { day: string; reason: 'leave' | 'holiday' };

export const DAY_OFF_LABELS: Record<DayOff['reason'], string> = {
  leave: 'Congé',
  holiday: 'Jour férié',
};

export type HoursSummary = {
  from: string;
  to: string;
  totalMinutes: number;
  // Monday to Friday only
  daysOff: DayOff[];
  periods: PeriodSummary[];
};

export type DayRow = {
  day: string;
  workedMinutes: number;
  autoBreakMinutes: number;
  breakSkipped: boolean;
  firstClockIn: string | null;
  lastClockOut: string | null;
  sessions: number;
  status: PeriodSummary['status'] | null;
  off: DayOff['reason'] | null;
};

const OPEN_REFRESH_MS = 60_000;
const ANOMALIES_KEY = [...MY_CLOCKS_KEY, 'anomalies'] as const;

// Under MY_CLOCKS_KEY: clocking from the home page refreshes it
export function useHoursSummary(from: string, to: string) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: [...MY_CLOCKS_KEY, 'summary', from, to],
    queryFn: () =>
      api.get<HoursSummary>(`/users/me/clocks/summary?from=${from}&to=${to}&groupBy=day`),
    refetchInterval: query => refreshWhileOpen(query.state.data),
    placeholderData: keepPreviousData,
  });

  // An open session past the threshold leaves the summary as an anomaly: recount them
  const open = refreshWhileOpen(query.data) !== false;
  const wasOpen = useRef(open);
  useEffect(() => {
    if (wasOpen.current && !open) {
      // Several hooks may share this summary: reuse a recount already running
      queryClient.invalidateQueries({ queryKey: ANOMALIES_KEY }, { cancelRefetch: false });
    }
    wasOpen.current = open;
  }, [open, queryClient]);

  return query;
}

export function refreshWhileOpen(data?: HoursSummary): number | false {
  return data?.periods.some(period => period.status === 'open') ? OPEN_REFRESH_MS : false;
}

// Only meta.total is read
export function useAnomalyCount(from: string, to: string) {
  return useQuery({
    queryKey: [...ANOMALIES_KEY, from, to],
    queryFn: () =>
      api.get<Paginated<Session>>(`/users/me/clocks?status=anomaly&from=${from}&to=${to}&limit=1`),
    select: page => page.meta.total,
  });
}

export function fillDays(
  summary: Pick<HoursSummary, 'periods' | 'daysOff'>,
  days: readonly string[]
): DayRow[] {
  const byDay = new Map(summary.periods.map(period => [period.period, period]));
  const offByDay = new Map(summary.daysOff.map(({ day, reason }) => [day, reason]));
  return days.map(day => {
    const off = offByDay.get(day) ?? null;
    const period = byDay.get(day);
    if (!period)
      return {
        day,
        workedMinutes: 0,
        autoBreakMinutes: 0,
        breakSkipped: false,
        firstClockIn: null,
        lastClockOut: null,
        sessions: 0,
        status: null,
        off,
      };
    const {
      workedMinutes,
      autoBreakMinutes,
      breakSkipped,
      firstClockIn,
      lastClockOut,
      sessions,
      status,
    } = period;
    return {
      day,
      workedMinutes,
      autoBreakMinutes,
      breakSkipped,
      firstClockIn,
      lastClockOut,
      sessions,
      status,
      off,
    };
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
