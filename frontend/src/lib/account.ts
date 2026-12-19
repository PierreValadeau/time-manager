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

const E164_PATTERN = /^\+[1-9]\d{1,14}$/;
// The leading 0 is dropped after the French country code
const FRENCH_TRUNK_ZERO = /^\+330/;

// E.164 number, null when empty (clears it), undefined when invalid
export function parsePhoneNumber(input: string): string | null | undefined {
  const compact = input.replace(/[\s.()-]/g, '');
  if (!compact) return null;
  const international = compact
    .replace(/^00/, '+')
    .replace(/^0(?=\d{9}$)/, '+33')
    .replace(FRENCH_TRUNK_ZERO, '+33');
  return E164_PATTERN.test(international) ? international : undefined;
}

export function refusedField(error: unknown, field: string) {
  if (!(error instanceof ApiError) || error.status !== 400) return undefined;
  return error.details?.find(detail => detail.field === field);
}

// PUT /users/me: no role, only the admin can change it
export function useUpdateProfile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: ProfileInput) => api.put<User>('/users/me', input),
    onSuccess: user =>
      queryClient.setQueryData<User | null>(ME_QUERY_KEY, current =>
        current?.id === user.id ? user : current
      ),
  });
}

export function useChangePassword() {
  return useMutation({
    mutationFn: (input: PasswordInput) => api.put<void>('/auth/password', input),
  });
}

export function useDeleteAccount(onDeleted: () => void) {
  return useMutation({
    mutationFn: async () => {
      try {
        await api.delete<void>('/users/me');
      } catch (error) {
        if (!(error instanceof ApiError && error.status === 404)) throw error;
      }
    },
    onSuccess: onDeleted,
  });
}
