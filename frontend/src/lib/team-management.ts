import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Role, User } from '../auth/auth-context';
import { api, ApiError } from './api';
import type { Paginated } from './clocks';
import { fetchAllPages, TEAMS_KEY, type Person, type TeamListItem } from './team';

// GET /teams/:id
export type Team = {
  id: string;
  name: string;
  description: string | null;
  // Lunch break in minutes, null when nothing is taken off automatically
  breakMinutes: number | null;
  manager: Person;
  members: Person[];
};

// Body of POST /teams and PUT /teams/:id
export type TeamInput = {
  name: string;
  description: string | null;
  managerId: string;
  breakMinutes: number | null;
};

// GET /users item: the fields a manager gets for anyone
export type UserListItem = Person & { role: Role };

export const TEAMS_PAGE_SIZE = 20;
export const USER_SEARCH_LIMIT = 10;

const teamKey = (id: string) => [...TEAMS_KEY, id, 'detail'] as const;

// Same rule as the API: the designated manager or the admin
export const canManageTeam = (user: User, team: Pick<Team, 'manager'>) =>
  user.role === 'admin' || (user.role === 'manager' && team.manager.id === user.id);

export const errorMessage = (error: unknown, fallback: string) =>
  error instanceof ApiError && error.status < 500 && error.code !== 'VALIDATION_ERROR'
    ? error.message
    : fallback;

export function useTeams(page: number, search: string) {
  const params = new URLSearchParams({ page: String(page), limit: String(TEAMS_PAGE_SIZE) });
  if (search) params.set('search', search);
  return useQuery({
    queryKey: [...TEAMS_KEY, 'page', page, search],
    queryFn: () => api.get<Paginated<TeamListItem>>(`/teams?${params}`),
    placeholderData: keepPreviousData,
  });
}

export function useTeam(id: string) {
  return useQuery({
    queryKey: teamKey(id),
    queryFn: () => api.get<Team>(`/teams/${encodeURIComponent(id)}`),
  });
}

export function useManagers() {
  return useQuery({
    queryKey: ['users', 'managers'],
    queryFn: () => fetchAllPages<UserListItem>('/users?role=manager&'),
  });
}

// Runs once a search is submitted
export function useUserSearch(search: string) {
  const params = new URLSearchParams({ search, limit: String(USER_SEARCH_LIMIT) });
  return useQuery({
    queryKey: ['users', 'search', search],
    queryFn: () => api.get<Paginated<UserListItem>>(`/users?${params}`),
    enabled: search !== '',
  });
}

// Creates the team, or replaces it when an id is given
export function useSaveTeam(id: string | undefined, onSaved: (team: Team) => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: TeamInput) =>
      id ? api.put<Team>(`/teams/${id}`, input) : api.post<Team>('/teams', input),
    onSuccess: team => {
      queryClient.setQueryData(teamKey(team.id), team);
      void queryClient.invalidateQueries({ queryKey: TEAMS_KEY });
      onSaved(team);
    },
  });
}

export function useDeleteTeam(id: string, onDeleted: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.delete<void>(`/teams/${id}`),
    onSuccess: () => {
      queryClient.removeQueries({ queryKey: TEAMS_KEY, type: 'inactive' });
      void queryClient.invalidateQueries({ queryKey: TEAMS_KEY, refetchType: 'none' });
      // Refreshes the page the user may have moved to, but never the deleted team
      void queryClient.invalidateQueries({
        queryKey: TEAMS_KEY,
        predicate: ({ queryKey }) => queryKey[1] !== id,
      });
      onDeleted();
    },
  });
}

// Adds or removes a member, then waits for the refreshed list before calling onDone
export function useTeamMember(
  teamId: string,
  action: 'add' | 'remove',
  onDone: (user: Person) => void
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (user: Person) => {
      const path = `/teams/${teamId}/members/${user.id}`;
      return action === 'add' ? api.put<void>(path) : api.delete<void>(path);
    },
    onSuccess: async (_data, user) => {
      await queryClient.invalidateQueries({ queryKey: TEAMS_KEY });
      onDone(user);
    },
  });
}
