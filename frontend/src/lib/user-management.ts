import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Role, User } from '../auth/auth-context';
import { api, ApiError } from './api';
import type { Paginated } from './clocks';
import { TEAMS_KEY, type Person } from './team';

// GET /users item and GET /users/:id. The API leaves out the contact details of the people
// a manager does not manage: email is then undefined
export type ManagedUser = Person & {
  role: Role;
  email?: string;
  phoneNumber?: string | null;
};

// Body of POST /users and PUT /users/:id
export type UserInput = {
  firstName: string;
  lastName: string;
  email: string;
  // null clears it on an update; left out on a creation, which refuses null
  phoneNumber?: string | null;
  // Only sent by the admin
  role?: Role;
};

// Every user query starts with this key, the ones of the team pages included
export const USERS_KEY = ['users'] as const;
export const USERS_PAGE_SIZE = 20;
// Lifetime of the link to choose a password: SETUP_TOKEN_TTL_MS in backend/src/lib/token.ts
export const SETUP_LINK_HOURS = 72;

const userKey = (id: string) => [...USERS_KEY, 'detail', id] as const;

// An email in the answer means that the API sees the person in one of the manager's teams
const isManagedEmployee = (me: User, user: ManagedUser) =>
  me.role === 'manager' && user.role === 'employee' && user.email !== undefined;

// Same rules as PUT /users/:id. Own account: edited from the account page
export const canEditUser = (me: User, user: ManagedUser) =>
  user.id !== me.id && (me.role === 'admin' || isManagedEmployee(me, user));

// Same rules as DELETE /users/:id: the admin account can never be removed
export const canDeleteUser = (me: User, user: ManagedUser) =>
  canEditUser(me, user) && user.role !== 'admin';

export function useUsers(page: number, search: string) {
  const params = new URLSearchParams({ page: String(page), limit: String(USERS_PAGE_SIZE) });
  if (search) params.set('search', search);
  return useQuery({
    queryKey: [...USERS_KEY, 'page', page, search],
    queryFn: () => api.get<Paginated<ManagedUser>>(`/users?${params}`),
    placeholderData: keepPreviousData,
  });
}

export function useUser(id: string) {
  return useQuery({
    queryKey: userKey(id),
    queryFn: () => api.get<ManagedUser>(`/users/${encodeURIComponent(id)}`),
  });
}

// Creates the account, or updates it when an id is given
export function useSaveUser(id: string | undefined, onSaved: (user: ManagedUser) => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: UserInput) =>
      id ? api.put<ManagedUser>(`/users/${encodeURIComponent(id)}`, input) : api.post<ManagedUser>('/users', input),
    onSuccess: user => {
      void queryClient.invalidateQueries({ queryKey: USERS_KEY });
      // The team pages show the names too
      void queryClient.invalidateQueries({ queryKey: TEAMS_KEY });
      onSaved(user);
    },
  });
}

// Anonymizes the account: the API then answers as if it no longer existed
export function useDeleteUser(id: string, onDeleted: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      try {
        await api.delete<void>(`/users/${encodeURIComponent(id)}`);
      } catch (error) {
        // Already deleted by someone else: the result is the one asked for
        if (!(error instanceof ApiError && error.status === 404)) throw error;
      }
    },
    onSuccess: () => {
      // Refreshes the lists, but never the deleted account, which would show a 404 before the page closes
      const isDeletedUser = (queryKey: readonly unknown[]) => queryKey[1] === 'detail' && queryKey[2] === id;
      void queryClient.invalidateQueries({
        queryKey: USERS_KEY,
        predicate: ({ queryKey }) => !isDeletedUser(queryKey),
      });
      void queryClient.invalidateQueries({ queryKey: userKey(id), refetchType: 'none' });
      // The account has left its teams
      void queryClient.invalidateQueries({ queryKey: TEAMS_KEY });
      onDeleted();
    },
  });
}
