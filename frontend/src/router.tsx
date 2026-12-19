import { createBrowserRouter } from 'react-router';
import Layout from './components/Layout';
import { CLOCKING_ROLES, MANAGER_ROLES } from './auth/auth-context';
import { LOGIN_PATH, RequireAuth, RequireRole } from './auth/guards';
import type { RouteHandle } from './lib/page-title';
import HomePage from './pages/HomePage';
import LoginPage from './pages/LoginPage';
import MyHoursPage from './pages/MyHoursPage';
import NotFoundPage from './pages/NotFoundPage';
import TeamDashboardPage from './pages/TeamDashboardPage';

export const router = createBrowserRouter([
  { path: LOGIN_PATH, element: <LoginPage />, handle: { title: 'Connexion' } satisfies RouteHandle },
  {
    element: <RequireAuth />,
    children: [
      {
        element: <Layout />,
        children: [
          { index: true, element: <HomePage />, handle: { title: 'Accueil' } satisfies RouteHandle },
          {
            element: <RequireRole roles={CLOCKING_ROLES} />,
            children: [
              { path: 'mes-heures', element: <MyHoursPage />, handle: { title: 'Mes heures' } satisfies RouteHandle },
            ],
          },
          {
            element: <RequireRole roles={MANAGER_ROLES} />,
            children: [
              { path: 'equipe', element: <TeamDashboardPage />, handle: { title: 'Mon équipe' } satisfies RouteHandle },
            ],
          },
          { path: '*', element: <NotFoundPage />, handle: { title: 'Page introuvable' } satisfies RouteHandle },
        ],
      },
    ],
  },
]);
