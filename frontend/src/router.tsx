import { createBrowserRouter } from 'react-router';
import { CLOCKING_ROLES, MANAGER_ROLES } from './auth/auth-context';
import { LOGIN_PATH, RequireAuth, RequireRole } from './auth/guards';
import Layout from './components/Layout';
import type { RouteHandle } from './lib/page-title';
import HomePage from './pages/HomePage';
import LoginPage from './pages/LoginPage';
import MyHoursPage from './pages/MyHoursPage';
import NotFoundPage from './pages/NotFoundPage';
import TeamCreatePage from './pages/TeamCreatePage';
import TeamDashboardPage from './pages/TeamDashboardPage';
import TeamEditPage from './pages/TeamEditPage';
import TeamPage from './pages/TeamPage';
import TeamsPage from './pages/TeamsPage';

export const router = createBrowserRouter([
  {
    path: LOGIN_PATH,
    element: <LoginPage />,
    handle: { title: 'Connexion' } satisfies RouteHandle,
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
            ],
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
