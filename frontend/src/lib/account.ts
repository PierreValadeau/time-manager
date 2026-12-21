import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ME_QUERY_KEY, type User } from '../auth/auth-context';
import { api, ApiError } from './api';

export const MAX_NAME_LENGTH = 100;

export type ProfileInput = {
  firstName: string;
  lastName: string;
  email: string;
  phoneNumber: string | null;
};

export type PasswordInput = { currentPassword: string; newPassword: string };

// E.164, minus the numbers too short to exist
const E164_PATTERN = /^\+[1-9]\d{6,14}$/;
const FRENCH_PATTERN = /^\+33[1-9]\d{8}$/;
// The leading 0 is dropped after a country code: "+41 (0)22", and "+33 06" for France
const TRUNK_ZERO = /^(\s*(?:\+|00)[\d\s.-]+)\(0\)/;
const FRENCH_TRUNK_ZERO = /^\+330/;

// E.164 number, null when empty (clears it), undefined when invalid
export function parsePhoneNumber(input: string): string | null | undefined {
  const compact = input.replace(TRUNK_ZERO, '$1').replace(/[\s.()-]/g, '');
  if (!compact) return null;
  const international = compact
    .replace(/^00/, '+')
    .replace(/^0(?=\d{9}$)/, '+33')
    .replace(FRENCH_TRUNK_ZERO, '+33');
  const pattern = international.startsWith('+33') ? FRENCH_PATTERN : E164_PATTERN;
  return pattern.test(international) ? international : undefined;
}

export function refusedField(error: unknown, field: string) {
  if (!(error instanceof ApiError) || error.status !== 400) return undefined;
  return error.details?.find(detail => detail.field === field);
}

// The shown id rather than /users/me: another tab may have signed someone else in.
// No role in the body, only the admin can change it
export function useUpdateProfile(userId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: ProfileInput) => api.put<User>(`/users/${userId}`, input),
    onSuccess: user => {
      queryClient.setQueryData<User | null>(ME_QUERY_KEY, current =>
        current?.id === user.id ? user : current
      );
      // An older answer still on its way must not undo it
      void queryClient.cancelQueries({ queryKey: ME_QUERY_KEY });
    },
  });
}

export function useChangePassword() {
  return useMutation({
    mutationFn: (input: PasswordInput) => api.put<void>('/auth/password', input),
  });
}

// Same id rule as useUpdateProfile
export function useDeleteAccount(userId: string, onDeleted: () => void) {
  return useMutation({
    mutationFn: async () => {
      try {
        await api.delete<void>(`/users/${userId}`);
      } catch (error) {
        if (!(error instanceof ApiError && error.status === 404)) throw error;
      }
    },
    onSuccess: onDeleted,
  });
}
