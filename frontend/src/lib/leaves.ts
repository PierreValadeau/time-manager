import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api } from './api';
import { MY_CLOCKS_KEY, type Paginated } from './clocks';
import { parseDay } from './periods';
import { TEAMS_KEY, type Person } from './team';

export type LeaveStatus = 'pending' | 'approved' | 'rejected';

// startDate and endDate are local days (YYYY-MM-DD), both included
export type Leave = {
  id: string;
  userId: string;
  startDate: string;
  endDate: string;
  status: LeaveStatus;
  approvedBy: string | null;
  createdAt: string;
};

// GET /leaves item: a leave with its owner
export type ManagedLeave = Leave & { user: Person };

export type LeaveInput = { startDate: string; endDate: string };
export type Decision = Exclude<LeaveStatus, 'pending'>;

export const LEAVES_PAGE_SIZE = 20;
// Same bound as the API
export const MAX_LEAVE_DAYS = 366;
export const MIN_LEAVE_DAY = '2000-01-01';
export const MAX_LEAVE_DAY = '2099-12-31';

export const LEAVE_STATUS_LABELS: Record<LeaveStatus, string> = {
  pending: 'En attente',
  approved: 'Approuvé',
  rejected: 'Refusé',
};

const LEAVES_KEY = ['leaves'] as const;

// A leave changes the goals of "Mes heures" too
function refreshLeaves(queryClient: QueryClient) {
  void queryClient.invalidateQueries({ queryKey: LEAVES_KEY });
  void queryClient.invalidateQueries({ queryKey: MY_CLOCKS_KEY });
}

const dayFormat = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });

export function formatLeave({ startDate, endDate }: LeaveInput): string {
  const start = dayFormat.format(parseDay(startDate));
  return startDate === endDate ? start : `${start} - ${dayFormat.format(parseDay(endDate))}`;
}

// Same rule as the API: an approved leave can no longer be cancelled from its first day
export const canCancel = (leave: Leave, today: string) =>
  leave.status === 'pending' || (leave.status === 'approved' && leave.startDate > today);

export function useMyLeaves(page: number) {
  return useQuery({
    queryKey: [...LEAVES_KEY, 'me', page],
    queryFn: () => api.get<Paginated<Leave>>(`/users/me/leaves?page=${page}&limit=${LEAVES_PAGE_SIZE}`),
    placeholderData: keepPreviousData,
  });
}

export function useManagedLeaves(status: LeaveStatus, page: number) {
  return useQuery({
    queryKey: [...LEAVES_KEY, 'managed', status, page],
    queryFn: () =>
      api.get<Paginated<ManagedLeave>>(`/leaves?status=${status}&page=${page}&limit=${LEAVES_PAGE_SIZE}`),
    placeholderData: keepPreviousData,
  });
}

export function useCreateLeave(onCreated: (leave: Leave) => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: LeaveInput) => api.post<Leave>('/leaves', input),
    onSuccess: leave => {
      void queryClient.invalidateQueries({ queryKey: LEAVES_KEY });
      onCreated(leave);
    },
  });
}

export function useCancelLeave(onCancelled: (leave: Leave) => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (leave: Leave) => api.delete<void>(`/leaves/${leave.id}`),
    onSuccess: (_data, leave) => onCancelled(leave),
    // Even on failure: a 404 or a 409 means the leave changed meanwhile
    onSettled: () => refreshLeaves(queryClient),
  });
}

export function useDecideLeave(onDecided: (leave: ManagedLeave, status: Decision) => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ leave, status }: { leave: ManagedLeave; status: Decision }) =>
      api.put<Leave>(`/leaves/${leave.id}`, { status }),
    onSuccess: (_data, { leave, status }) => {
      // Approved leave changes the averages and the overtime of the teams
      void queryClient.invalidateQueries({ queryKey: TEAMS_KEY });
      onDecided(leave, status);
    },
    onSettled: () => refreshLeaves(queryClient),
  });
}
