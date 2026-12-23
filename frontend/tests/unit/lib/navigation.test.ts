import { describe, expect, it } from 'vitest';
import { HouseIcon, UsersIcon } from '@phosphor-icons/react';
import { MANAGER_ROLES } from '../../../src/auth/auth-context';
import { navItemsFor, type NavItem } from '../../../src/lib/navigation';

const items: NavItem[] = [
  { to: '/', label: 'Accueil', short: 'Accueil', icon: HouseIcon },
  { to: '/utilisateurs', label: 'Utilisateurs', short: 'Équipe', icon: UsersIcon, roles: MANAGER_ROLES },
];

const paths = (navItems: NavItem[]) => navItems.map(({ to }) => to);

describe('navItemsFor', () => {
  it('hides the manager entries from an employee', () => {
    expect(paths(navItemsFor('employee', items))).toEqual(['/']);
  });

  it.each(['manager', 'admin'] as const)('shows every entry to a %s', (role) => {
    expect(paths(navItemsFor(role, items))).toEqual(['/', '/utilisateurs']);
  });
});

describe('NAV_ITEMS', () => {
  it('shows "Mes heures" to the roles that clock, not to the admin', () => {
    expect(paths(navItemsFor('employee'))).toContain('/mes-heures');
    expect(paths(navItemsFor('manager'))).toContain('/mes-heures');
    expect(paths(navItemsFor('admin'))).not.toContain('/mes-heures');
  });

  it('shows "Mon équipe" to the manager and the admin, not to an employee', () => {
    expect(paths(navItemsFor('manager'))).toContain('/equipe');
    expect(paths(navItemsFor('admin'))).toContain('/equipe');
    expect(paths(navItemsFor('employee'))).not.toContain('/equipe');
  });

  it('shows "Utilisateurs" to the manager and the admin, not to an employee', () => {
    expect(paths(navItemsFor('manager'))).toContain('/utilisateurs');
    expect(paths(navItemsFor('admin'))).toContain('/utilisateurs');
    expect(paths(navItemsFor('employee'))).not.toContain('/utilisateurs');
  });

  it.each(['employee', 'manager', 'admin'] as const)('shows "Équipes" and "Congés" to a %s', (role) => {
    expect(paths(navItemsFor(role))).toEqual(expect.arrayContaining(['/equipes', '/conges']));
  });
});
