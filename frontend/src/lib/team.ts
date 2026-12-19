import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { User } from '../auth/auth-context';
import { api } from './api';
import type { Paginated, Session } from './clocks';
import { formatTime, localDay } from './time';

export type Person = { id: string; firstName: string; lastName: string };

// GET /teams list item (contract, section 5)
export type TeamListItem = {
  id: string;
  name: string;
  description: string | null;
  manager: Person;
  memberCount: number;
};

// GET /teams/:id/summary, minutes; null when there is nothing to measure
export type TeamSummary = {
  teamId: string;
  from: string;
  to: string;
  averageDailyMinutes: number | null;
  averageWeeklyMinutes: number | null;
  members: {
    userId: string;
    firstName: string;
    lastName: string;
    averageDailyMinutes: number | null;
    averageWeeklyMinutes: number | null;
  }[];
};

type Kpi = { value: number | null; unit: 'percent' | 'minutes' };

// GET /reports?teamId=...
export type TeamReport = {
  from: string;
  to: string;
  scope: { teamId: string | null; employees: number };
  kpis: { punctualityRate: Kpi; overtimeMinutes: Kpi };
};

// GET /teams/:id/clocks item: a session with its owner
export type TeamSession = Session & { user: Person };

export type Correction = { clockIn: string; clockOut: string; reason: string };

// Every team query starts with this key: a correction refreshes them all
export const TEAMS_KEY = ['teams'] as const;

const MAX_LIMIT = 100;

// A manager sees every team in GET /teams but only reads the ones they manage
export function useManagedTeams(user: User) {
  return useQuery({
    queryKey: [...TEAMS_KEY, 'list'],
    queryFn: () => api.get<Paginated<TeamListItem>>(`/teams?limit=${MAX_LIMIT}`),
    select: page =>
      user.role === 'admin' ? page.data : page.data.filter(team => team.manager.id === user.id),
  });
}

export function useTeamSummary(teamId: string, from: string, to: string) {
  return useQuery({
    queryKey: [...TEAMS_KEY, teamId, 'summary', from, to],
    queryFn: () => api.get<TeamSummary>(`/teams/${teamId}/summary?from=${from}&to=${to}`),
    placeholderData: keepPreviousData,
  });
}

export function useTeamReport(teamId: string, from: string, to: string) {
  return useQuery({
    queryKey: [...TEAMS_KEY, teamId, 'report', from, to],
    queryFn: () => api.get<TeamReport>(`/reports?from=${from}&to=${to}&teamId=${teamId}`),
    placeholderData: keepPreviousData,
  });
}

// Sessions to correct, most recent first
export function useTeamAnomalies(teamId: string, from: string, to: string) {
  return useQuery({
    queryKey: [...TEAMS_KEY, teamId, 'anomalies', from, to],
    queryFn: () =>
      api.get<Paginated<TeamSession>>(
        `/teams/${teamId}/clocks?status=anomaly&from=${from}&to=${to}&limit=${MAX_LIMIT}`
      ),
  });
}

// A corrected session leaves the anomalies and enters the averages and KPIs
export function useCorrectSession() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: Correction & { id: string }) =>
      api.put<Session>(`/clocks/${id}`, body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: TEAMS_KEY }),
  });
}

// ISO instant to the value of <input type="datetime-local">, in the browser zone
export function toLocalInput(iso: string): string {
  const date = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}`
  );
}

// A datetime-local value has no offset: new Date() reads it as local time
export function fromLocalInput(value: string): string {
  return new Date(value).toISOString();
}

// 91.4 -> "91,4 %", null -> "-"
export function formatPercent(value: number | null): string {
  return value === null
    ? '-'
    : `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 }).format(value)}\u00a0%`;
}

const sessionDayFormat = new Intl.DateTimeFormat('fr-FR', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});

export const fullName = (person: { firstName: string; lastName: string }) =>
  `${person.firstName} ${person.lastName}`;

// "Camille Durand, lun. 2 nov., 09:00 - sans départ"
export function sessionLabel(session: TeamSession): string {
  const start = `${sessionDayFormat.format(new Date(session.clockIn))}, ${formatTime(session.clockIn)}`;
  let end = 'sans départ';
  if (session.clockOut) {
    const sameDay = localDay(new Date(session.clockOut)) === localDay(new Date(session.clockIn));
    end = sameDay
      ? formatTime(session.clockOut)
      : `${sessionDayFormat.format(new Date(session.clockOut))}, ${formatTime(session.clockOut)}`;
  }
  return `${fullName(session.user)}, ${start} - ${end}`;
}
