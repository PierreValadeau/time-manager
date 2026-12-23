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
    // Finished days over 6 h declared without break
    daysWithoutBreak: number;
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

// breakTaken: sent only when the team has a break to take off
export type Correction = { clockIn: string; clockOut: string; reason: string; breakTaken?: boolean };

// Every team query starts with this key: a correction refreshes them all
export const TEAMS_KEY = ['teams'] as const;

const MAX_LIMIT = 100;

// Every page of a list; path ends with "?" or "&"
export async function fetchAllPages<T>(path: string): Promise<T[]> {
  const fetchPage = (page: number) =>
    api.get<Paginated<T>>(`${path}page=${page}&limit=${MAX_LIMIT}`);
  const first = await fetchPage(1);
  const pageCount = Math.ceil(first.meta.total / MAX_LIMIT);
  const others = await Promise.all(
    Array.from({ length: Math.max(0, pageCount - 1) }, (_, i) => fetchPage(i + 2))
  );
  return [first, ...others].flatMap(page => page.data);
}

// A manager sees every team in GET /teams but only reads the ones they manage
export function useManagedTeams(user: User) {
  return useQuery({
    queryKey: [...TEAMS_KEY, 'list'],
    queryFn: () => fetchAllPages<TeamListItem>('/teams?'),
    select: teams =>
      user.role === 'admin' ? teams : teams.filter(team => team.manager.id === user.id),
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

// Sessions to correct, most recent first: meta.total can exceed the page
export function useTeamAnomalies(teamId: string, from: string, to: string) {
  return useQuery({
    queryKey: [...TEAMS_KEY, teamId, 'anomalies', from, to],
    queryFn: () =>
      api.get<Paginated<TeamSession>>(
        `/teams/${teamId}/clocks?status=anomaly&from=${from}&to=${to}&limit=${MAX_LIMIT}`
      ),
    // The dates change at midnight: keeps the open form meanwhile
    placeholderData: keepPreviousData,
  });
}

// A corrected session leaves the anomalies and enters the averages and KPIs
export function useCorrectSession(
  onCorrected: (session: TeamSession) => void,
  onRefused: (session: TeamSession, error: Error) => void
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ session, correction }: { session: TeamSession; correction: Correction }) =>
      api.put<Session>(`/clocks/${session.id}`, correction),
    onSuccess: (_, { session }) => {
      // Not awaited: the confirmation must not depend on the refetches
      void queryClient.invalidateQueries({ queryKey: TEAMS_KEY });
      onCorrected(session);
    },
    onError: (error, { session }) => onRefused(session, error),
  });
}

// A day the employee never clocked, added afterwards by their manager
export type NewDay = { teamId: string; member: Person; day: Correction };

// POST /users/:id/clocks: the new session enters the averages and KPIs
export function useCreateSession(
  onCreated: (newDay: NewDay) => void,
  onRefused: (newDay: NewDay, error: Error) => void
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ member, day }: NewDay) =>
      api.post<Session>(`/users/${encodeURIComponent(member.id)}/clocks`, day),
    onSuccess: (_, newDay) => {
      void queryClient.invalidateQueries({ queryKey: TEAMS_KEY });
      onCreated(newDay);
    },
    onError: (error, newDay) => onRefused(newDay, error),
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

// An untouched field keeps its exact instant: the input drops the seconds and the DST offset
export function editedInstant(value: string, original: string | null): string {
  return original && toLocalInput(original) === value ? original : fromLocalInput(value);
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
