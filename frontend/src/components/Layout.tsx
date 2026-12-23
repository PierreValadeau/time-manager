import { useRef, useState } from 'react';
import { NavLink, Outlet } from 'react-router';
import { ClockIcon, SignOutIcon, UserCircleIcon } from '@phosphor-icons/react';
import { ROLE_LABELS, useAuth, useCurrentUser, type User } from '../auth/auth-context';
import { APP_NAME, usePageTitle } from '../lib/page-title';
import { ACCOUNT_PATH, navItemsFor } from '../lib/navigation';
import { useFocusOnNavigation } from '../lib/useFocusOnNavigation';
import { Button } from './ui';
import './Layout.css';

const todayLabel = new Intl.DateTimeFormat('fr-FR', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});

const initials = ({ firstName, lastName }: User) => `${firstName.charAt(0)}${lastName.charAt(0)}`.toUpperCase();

function Brand() {
  return (
    <div className="brand">
      <span className="brand-mark" aria-hidden="true">
        <ClockIcon size={16} />
      </span>
      <span className="brand-name">{APP_NAME}</span>
    </div>
  );
}

// Signs out once: a second click while the request runs is ignored
function useLogout() {
  const { logout } = useAuth();
  const [pending, setPending] = useState(false);

  const handleLogout = async () => {
    setPending(true);
    try {
      await logout();
    } finally {
      setPending(false);
    }
  };

  return { pending, handleLogout };
}

// Layout commun à toutes les pages : navigation, en-tête de page, contenu de la route courante
function Layout() {
  const title = usePageTitle();
  const titleRef = useRef<HTMLHeadingElement>(null);
  useFocusOnNavigation(titleRef);
  const user = useCurrentUser();
  const { pending, handleLogout } = useLogout();
  const navItems = navItemsFor(user.role);
  const fullName = `${user.firstName} ${user.lastName}`;

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main">
        Aller au contenu
      </a>

      <aside className="sidebar">
        <Brand />
        <nav aria-label="Navigation principale" className="sidebar-nav">
          {navItems.map(({ to, label, icon: ItemIcon }) => (
            <NavLink key={to} to={to} end={to === '/'} className="sidebar-link">
              <ItemIcon size={18} aria-hidden="true" />
              {label}
            </NavLink>
          ))}
        </nav>

        <div className="sidebar-user">
          <NavLink to={ACCOUNT_PATH} className="sidebar-account" title="Mon compte">
            <span className="avatar" aria-hidden="true">
              {initials(user)}
            </span>
            <span className="sidebar-user-text">
              <span className="visually-hidden">Mon compte : </span>
              <span className="sidebar-user-name">{fullName}</span>
              {/* Without it NVDA reads "Camille DémoEmployé": the spans are blocks, with no space between them */}
              <span className="visually-hidden">, </span>
              <span className="sidebar-user-role">{ROLE_LABELS[user.role]}</span>
            </span>
          </NavLink>
          <Button variant="icon" aria-label="Se déconnecter" loading={pending} onClick={handleLogout}>
            <SignOutIcon size={18} aria-hidden="true" />
          </Button>
        </div>
      </aside>

      <div className="app-content">
        <main id="main" tabIndex={-1}>
          <header className="page-header">
            <div className="page-heading">
              <span className="page-date">{todayLabel.format(new Date())}</span>
              <h1 ref={titleRef} tabIndex={-1}>
                {title}
              </h1>
            </div>
            {/* The sidebar is hidden on mobile: account and sign-out move to the page header */}
            <div className="header-actions">
              <NavLink to={ACCOUNT_PATH} className="btn btn-icon" aria-label="Mon compte">
                <UserCircleIcon size={20} aria-hidden="true" />
              </NavLink>
              <Button variant="icon" aria-label="Se déconnecter" loading={pending} onClick={handleLogout}>
                <SignOutIcon size={20} aria-hidden="true" />
              </Button>
            </div>
          </header>
          <Outlet />
        </main>

        <nav aria-label="Navigation principale" className="tabbar">
          {navItems.map(({ to, short, icon: ItemIcon }) => (
            <NavLink key={to} to={to} end={to === '/'} className="tabbar-link">
              <ItemIcon size={22} aria-hidden="true" />
              {short}
            </NavLink>
          ))}
        </nav>
      </div>
    </div>
  );
}

export default Layout;
