import { createContext, useContext } from 'react';

export type Role = 'employee' | 'manager' | 'admin';

// Profile returned by POST /auth/login and GET /auth/me
export type User = {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  phoneNumber?: string | null;
  role: Role;
};

export type Credentials = { email: string; password: string };

// Roles allowed on the manager pages (users, teams, reports)
export const MANAGER_ROLES: readonly Role[] = ['manager', 'admin'];

// Roles that clock in and out: POST /clocks refuses the admin
export const CLOCKING_ROLES: readonly Role[] = ['employee', 'manager'];

export const ROLE_LABELS: Record<Role, string> = {
  employee: 'Employé',
  manager: 'Manager',
  admin: 'Administrateur',
};

// Cache key of the signed-in user: null means nobody is signed in
export const ME_QUERY_KEY = ['auth', 'me'] as const;

export type AuthState =
  | { status: 'loading'; user: null }
  // The session could not be checked: 'network' when no response came back, 'server' for an error response
  | { status: 'error'; user: null; reason: 'network' | 'server' }
  // signedOut: the user chose to leave, as opposed to an expired session or a first visit
  | { status: 'anonymous'; user: null; signedOut: boolean }
  | { status: 'authenticated'; user: User };

export type AuthContextValue = AuthState & {
  login: (credentials: Credentials) => Promise<User>;
  logout: () => Promise<void>;
  endSession: () => void;
  retry: () => void;
};

export const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const auth = useContext(AuthContext);
  if (!auth) {
    throw new Error('useAuth must be used within an <AuthProvider>');
  }
  return auth;
}

// Signed-in user, for components rendered under <RequireAuth>
export function useCurrentUser(): User {
  const { user } = useAuth();
  if (!user) {
    throw new Error('useCurrentUser must be used under <RequireAuth>');
  }
  return user;
}

export function hasRole(user: User, roles: readonly Role[]): boolean {
  return roles.includes(user.role);
}
