import { CalendarBlankIcon, ClockCounterClockwiseIcon, HouseIcon, UserListIcon, UsersFourIcon, UsersThreeIcon, type Icon } from '@phosphor-icons/react';
import { CLOCKING_ROLES, MANAGER_ROLES, type Role } from '../auth/auth-context';

export type NavItem = {
  to: string;
  label: string;
  // Shorter label for the mobile tab bar
  short: string;
  icon: Icon;
  // Roles that see the entry; everyone when omitted
  roles?: readonly Role[];
};

// Opened from the user block of the layout, not from a navigation entry
export const ACCOUNT_PATH = '/mon-compte';

// Navigation entries: sidebar on desktop, tab bar on mobile
export const NAV_ITEMS: NavItem[] = [
  { to: '/', label: 'Accueil', short: 'Accueil', icon: HouseIcon },
  { to: '/mes-heures', label: 'Mes heures', short: 'Heures', icon: ClockCounterClockwiseIcon, roles: CLOCKING_ROLES },
  { to: '/conges', label: 'Congés', short: 'Congés', icon: CalendarBlankIcon },
  { to: '/equipe', label: 'Mon équipe', short: 'Suivi', icon: UsersThreeIcon, roles: MANAGER_ROLES },
  { to: '/equipes', label: 'Équipes', short: 'Équipes', icon: UsersFourIcon },
  { to: '/utilisateurs', label: 'Utilisateurs', short: 'Comptes', icon: UserListIcon, roles: MANAGER_ROLES },
];

// Hides the entries the role cannot open (the routes are guarded by <RequireRole> anyway)
export function navItemsFor(role: Role, items: readonly NavItem[] = NAV_ITEMS): NavItem[] {
  return items.filter((item) => !item.roles || item.roles.includes(role));
}
