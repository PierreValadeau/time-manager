import { createBrowserRouter } from 'react-router';
import { CLOCKING_ROLES, MANAGER_ROLES } from './auth/auth-context';
import { LOGIN_PATH, RequireAuth, RequireRole } from './auth/guards';
import Layout from './components/Layout';
import { ACCOUNT_PATH } from './lib/navigation';
import type { RouteHandle } from './lib/page-title';
import AccountPage from './pages/AccountPage';
import ForgotPasswordPage from './pages/ForgotPasswordPage';
import HomePage from './pages/HomePage';
import LeavesPage from './pages/LeavesPage';
import LoginPage, { FORGOT_PASSWORD_PATH } from './pages/LoginPage';
import MyHoursPage from './pages/MyHoursPage';
import NotFoundPage from './pages/NotFoundPage';
import ResetPasswordPage from './pages/ResetPasswordPage';
import TeamCreatePage from './pages/TeamCreatePage';
import TeamDashboardPage from './pages/TeamDashboardPage';
import TeamEditPage from './pages/TeamEditPage';
import TeamPage from './pages/TeamPage';
import TeamsPage from './pages/TeamsPage';
import UserCreatePage from './pages/UserCreatePage';
import UserEditPage from './pages/UserEditPage';
import UsersPage from './pages/UsersPage';

export const router = createBrowserRouter([
  {
    path: LOGIN_PATH,
    element: <LoginPage />,
    handle: { title: 'Connexion' } satisfies RouteHandle,
  },
  {
    path: FORGOT_PASSWORD_PATH,
    element: <ForgotPasswordPage />,
    handle: { title: 'Mot de passe oublié' } satisfies RouteHandle,
  },
  // Path of the links emailed by the backend (forgotten password and first password)
  {
    path: '/reset-password',
    element: <ResetPasswordPage />,
    handle: { title: 'Nouveau mot de passe' } satisfies RouteHandle,
  },
  {
    element: <RequireAuth />,
    children: [
      {
        element: <Layout />,
        children: [
          {
            index: true,
            element: <HomePage />,
            handle: { title: 'Accueil' } satisfies RouteHandle,
          },
          {
            element: <RequireRole roles={CLOCKING_ROLES} />,
            children: [
              {
                path: 'mes-heures',
                element: <MyHoursPage />,
                handle: { title: 'Mes heures' } satisfies RouteHandle,
              },
            ],
          },
          {
            path: ACCOUNT_PATH,
            element: <AccountPage />,
            handle: { title: 'Mon compte' } satisfies RouteHandle,
          },
          {
            element: <RequireRole roles={MANAGER_ROLES} />,
            children: [
              {
                path: 'equipe',
                element: <TeamDashboardPage />,
                handle: { title: 'Mon équipe' } satisfies RouteHandle,
              },
              {
                path: 'equipes/nouvelle',
                element: <TeamCreatePage />,
                handle: { title: 'Nouvelle équipe' } satisfies RouteHandle,
              },
              {
                path: 'equipes/:id/modifier',
                element: <TeamEditPage />,
                handle: { title: 'Modifier l’équipe' } satisfies RouteHandle,
              },
              {
                path: 'utilisateurs',
                element: <UsersPage />,
                handle: { title: 'Utilisateurs' } satisfies RouteHandle,
              },
              {
                path: 'utilisateurs/nouveau',
                element: <UserCreatePage />,
                handle: { title: 'Nouvel utilisateur' } satisfies RouteHandle,
              },
              {
                path: 'utilisateurs/:id/modifier',
                element: <UserEditPage />,
                handle: { title: 'Modifier l’utilisateur' } satisfies RouteHandle,
              },
            ],
          },
          {
            path: 'conges',
            element: <LeavesPage />,
            handle: { title: 'Congés' } satisfies RouteHandle,
          },
          // Every role: the API limits an employee to their own teams
          {
            path: 'equipes',
            element: <TeamsPage />,
            handle: { title: 'Équipes' } satisfies RouteHandle,
          },
          {
            path: 'equipes/:id',
            element: <TeamPage />,
            handle: { title: 'Détail de l’équipe' } satisfies RouteHandle,
          },
          {
            path: '*',
            element: <NotFoundPage />,
            handle: { title: 'Page introuvable' } satisfies RouteHandle,
          },
        ],
      },
    ],
  },
]);
