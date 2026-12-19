import { createBrowserRouter } from 'react-router';
import Layout from './components/Layout';
import { CLOCKING_ROLES } from './auth/auth-context';
import { LOGIN_PATH, RequireAuth, RequireRole } from './auth/guards';
import { ACCOUNT_PATH } from './lib/navigation';
import type { RouteHandle } from './lib/page-title';
import AccountPage from './pages/AccountPage';
import ForgotPasswordPage from './pages/ForgotPasswordPage';
import HomePage from './pages/HomePage';
import LoginPage, { FORGOT_PASSWORD_PATH } from './pages/LoginPage';
import MyHoursPage from './pages/MyHoursPage';
import NotFoundPage from './pages/NotFoundPage';
import ResetPasswordPage from './pages/ResetPasswordPage';

// Manager pages go under <RequireRole roles={MANAGER_ROLES} />, inside the layout
export const router = createBrowserRouter([
  { path: LOGIN_PATH, element: <LoginPage />, handle: { title: 'Connexion' } satisfies RouteHandle },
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
          { index: true, element: <HomePage />, handle: { title: 'Accueil' } satisfies RouteHandle },
          {
            element: <RequireRole roles={CLOCKING_ROLES} />,
            children: [
              { path: 'mes-heures', element: <MyHoursPage />, handle: { title: 'Mes heures' } satisfies RouteHandle },
            ],
          },
          { path: ACCOUNT_PATH, element: <AccountPage />, handle: { title: 'Mon compte' } satisfies RouteHandle },
          { path: '*', element: <NotFoundPage />, handle: { title: 'Page introuvable' } satisfies RouteHandle },
        ],
      },
    ],
  },
]);
