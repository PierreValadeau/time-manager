import { describe, expect, it } from 'vitest';
import type { Role, User } from '../../../src/auth/auth-context';
import { canDeleteUser, canEditUser, type ManagedUser } from '../../../src/lib/user-management';

const me = (role: Role): User => ({ id: 'me', firstName: 'Nadia', lastName: 'Durand', email: 'nadia@example.com', role });
const person = (role: Role, email?: string): ManagedUser => ({ id: 'other', firstName: 'Bruno', lastName: 'Durand', role, email });
const EMAIL = 'bruno@example.com';

describe('canEditUser and canDeleteUser', () => {
  // [signed-in role, target, account, can edit, can delete]
  it.each([
    ['manager', 'an employee of their teams', person('employee', EMAIL), true, true],
    ['manager', 'an employee of another team', person('employee'), false, false],
    ['manager', 'another manager, member of their team', person('manager', EMAIL), false, false],
    ['manager', 'the admin', person('admin'), false, false],
    ['admin', 'an employee', person('employee', EMAIL), true, true],
    ['admin', 'a manager', person('manager', EMAIL), true, true],
    ['admin', 'an admin account', person('admin', EMAIL), true, false],
    ['employee', 'a colleague', person('employee', EMAIL), false, false],
  ] as const)('%s on %s', (role, _target, user, edit, remove) => {
    expect(canEditUser(me(role), user)).toBe(edit);
    expect(canDeleteUser(me(role), user)).toBe(remove);
  });

  it.each(['manager', 'admin'] as const)('leaves their own account to the account page (%s)', role => {
    expect(canEditUser(me(role), me(role))).toBe(false);
    expect(canDeleteUser(me(role), me(role))).toBe(false);
  });
});
