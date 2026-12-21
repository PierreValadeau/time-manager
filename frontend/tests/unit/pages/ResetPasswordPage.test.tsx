import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import AuthProvider from '../../../src/auth/AuthProvider';
import type { User } from '../../../src/auth/auth-context';
import { LOGIN_PATH } from '../../../src/auth/guards';
import { queryClient } from '../../../src/lib/queryClient';
import { INVALID_PASSWORD_MESSAGE } from '../../../src/lib/validation';
import LoginPage, { FORGOT_PASSWORD_PATH } from '../../../src/pages/LoginPage';
import ResetPasswordPage from '../../../src/pages/ResetPasswordPage';
import { expectNoA11yViolations } from '../components/ui/axe';

const RESET_PATH = '/reset-password';
const TOKEN = 'a-secret-token';
const PASSWORD = 'correct horse battery';

const employee: User = { id: 'u1', firstName: 'Léa', lastName: 'Martin', email: 'lea@trinity.market', role: 'employee' };

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const noContent = () => new Response(null, { status: 204 });
const apiError = (status: number, code: string, details?: { field: string; issue: string }[]) =>
  json(status, { error: { code, message: code, details } });
const refused = (field: string) => apiError(400, 'VALIDATION_ERROR', [{ field, issue: 'invalid' }]);

let fetchMock: ReturnType<typeof vi.fn>;
let resetResponse: () => Response | Promise<Response>;
let signedIn: boolean;

const callsTo = (path: string) => fetchMock.mock.calls.filter(([url]) => String(url).endsWith(path));
const resetCalls = () => callsTo('/auth/password/reset');

beforeEach(() => {
  signedIn = false;
  resetResponse = noContent;
  fetchMock = vi.fn(async (url: string) => {
    if (url.endsWith('/auth/password/reset')) return resetResponse();
    if (url.endsWith('/auth/logout')) return noContent();
    if (url.endsWith('/auth/me') && signedIn) return json(200, employee);
    return apiError(401, 'UNAUTHENTICATED');
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  queryClient.clear();
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

// StrictMode as in main.tsx: its double effects must not lose the token
function renderPage(entry = `${RESET_PATH}?token=${TOKEN}`) {
  const router = createMemoryRouter(
    [
      { path: RESET_PATH, element: <ResetPasswordPage />, handle: { title: 'Nouveau mot de passe' } },
      { path: LOGIN_PATH, element: <LoginPage />, handle: { title: 'Connexion' } },
      { path: '/', element: <p>Dashboard</p> },
    ],
    { initialEntries: [entry] },
  );
  render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <RouterProvider router={router} />
        </AuthProvider>
      </QueryClientProvider>
    </StrictMode>,
  );
  return router;
}

const passwordInput = () => screen.getByLabelText(/Nouveau mot de passe/);
const confirmationInput = () => screen.getByLabelText(/Confirmer le mot de passe/);
const submitButton = () => screen.getByRole('button', { name: 'Enregistrer' });

async function fillAndSubmit(password: string, confirmation = password) {
  if (password) await userEvent.type(passwordInput(), password);
  if (confirmation) await userEvent.type(confirmationInput(), confirmation);
  await userEvent.click(submitButton());
}

async function expectExpiredLink() {
  expect(await screen.findByRole('heading', { level: 1, name: 'Lien invalide ou expiré' })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Demander un nouveau lien' })).toHaveAttribute('href', FORGOT_PASSWORD_PATH);
  expect(screen.queryByRole('button', { name: 'Enregistrer' })).not.toBeInTheDocument();
  await expectNoA11yViolations(document.body);
}

describe('ResetPasswordPage: link', () => {
  it('shows the form and removes the token from the URL', async () => {
    const router = renderPage();

    expect(screen.getByRole('heading', { level: 1, name: 'Nouveau mot de passe' })).toBeInTheDocument();
    await waitFor(() => expect(router.state.location.search).toBe(''));
    expect(router.state.location.pathname).toBe(RESET_PATH);
    expect(router.state.historyAction).toBe('REPLACE');
    expect(passwordInput()).toHaveAttribute('autocomplete', 'new-password');
    expect(confirmationInput()).toHaveAttribute('autocomplete', 'new-password');
    expect(passwordInput()).toHaveAccessibleDescription('12 caractères minimum');
    await expectNoA11yViolations(document.body);
  });

  it('never stores the token in the browser', async () => {
    const router = renderPage();
    await waitFor(() => expect(router.state.location.search).toBe(''));

    expect(localStorage).toHaveLength(0);
    expect(sessionStorage).toHaveLength(0);
  });

  it.each([RESET_PATH, `${RESET_PATH}?token=`])('offers a new link when %s carries no token', async (entry) => {
    renderPage(entry);

    await expectExpiredLink();
    expect(document.title).toBe('Lien invalide ou expiré · Trinity Time');
    expect(resetCalls()).toHaveLength(0);
  });

  it('offers a new link when the backend refuses the token', async () => {
    resetResponse = () => refused('token');
    renderPage();

    await fillAndSubmit(PASSWORD);

    await expectExpiredLink();
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
  });
});

describe('ResetPasswordPage: validation', () => {
  it.each([
    ['empty', ''],
    ['too short', 'a'.repeat(11)],
  ])('flags a password that is %s', async (_case, password) => {
    renderPage();

    await fillAndSubmit(password);

    expect(passwordInput()).toHaveAccessibleDescription(`12 caractères minimum ${INVALID_PASSWORD_MESSAGE}`);
    expect(passwordInput()).toHaveFocus();
    expect(resetCalls()).toHaveLength(0);
  });

  it('flags a different confirmation', async () => {
    renderPage();

    await fillAndSubmit(PASSWORD, `${PASSWORD}!`);

    expect(confirmationInput()).toHaveAccessibleDescription('Les deux mots de passe sont différents.');
    expect(confirmationInput()).toHaveFocus();
    expect(passwordInput()).not.toHaveAttribute('aria-invalid');
    expect(resetCalls()).toHaveLength(0);
  });

  it('shows a password refused by the backend under the field', async () => {
    resetResponse = () => refused('newPassword');
    renderPage();

    await fillAndSubmit(PASSWORD);

    await waitFor(() => expect(passwordInput()).toHaveAttribute('aria-invalid', 'true'));
    expect(passwordInput()).toHaveAccessibleDescription(`12 caractères minimum ${INVALID_PASSWORD_MESSAGE}`);
    expect(passwordInput()).toHaveFocus();
  });
});

describe('ResetPasswordPage: submission', () => {
  it('sends the token read from the link, then confirms', async () => {
    const router = renderPage();
    await waitFor(() => expect(router.state.location.search).toBe(''));
    const status = screen.getByRole('status');
    expect(status).toBeEmptyDOMElement();

    await fillAndSubmit(PASSWORD);

    expect(await screen.findByText('Votre mot de passe est enregistré.')).toBeInTheDocument();
    expect(status).toHaveTextContent('Votre mot de passe est enregistré.');
    expect(resetCalls()).toHaveLength(1);
    expect(resetCalls()[0][1]).toMatchObject({
      method: 'POST',
      body: JSON.stringify({ token: TOKEN, newPassword: PASSWORD }),
    });
    expect(screen.getByRole('heading', { level: 1, name: 'Nouveau mot de passe' })).toHaveFocus();
    expect(screen.queryByRole('button', { name: 'Enregistrer' })).not.toBeInTheDocument();
    await expectNoA11yViolations(document.body);
  });

  it('signs out a user who was still signed in, so the link leads to the login form', async () => {
    signedIn = true;
    const router = renderPage();
    await waitFor(() => expect(queryClient.getQueryData(['auth', 'me'])).toEqual(employee));

    await fillAndSubmit(PASSWORD);
    await userEvent.click(await screen.findByRole('link', { name: 'Se connecter' }));

    expect(callsTo('/auth/logout')).toHaveLength(1);
    expect(await screen.findByRole('heading', { level: 1, name: 'Connexion' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(LOGIN_PATH);
  });

  it('sends a single request when the form is submitted twice', async () => {
    let resolveReset!: (response: Response) => void;
    resetResponse = () => new Promise((resolve) => (resolveReset = resolve));
    renderPage();

    await fillAndSubmit(PASSWORD);
    expect(submitButton()).toHaveAttribute('aria-busy', 'true');
    await userEvent.click(submitButton());
    await userEvent.type(confirmationInput(), '{Enter}');

    expect(resetCalls()).toHaveLength(1);
    resolveReset(noContent());
    expect(await screen.findByText('Votre mot de passe est enregistré.')).toBeInTheDocument();
  });

  it.each([
    ['a 429', () => apiError(429, 'TOO_MANY_REQUESTS'), 'Trop de tentatives. Réessayez dans quelques minutes.'],
    [
      'a 500',
      () => apiError(500, 'INTERNAL_ERROR'),
      'Enregistrement impossible pour le moment. Réessayez dans quelques instants.',
    ],
    [
      'a network failure',
      () => Promise.reject(new TypeError('Failed to fetch')),
      'Enregistrement impossible pour le moment. Réessayez dans quelques instants.',
    ],
  ])('explains %s and keeps the form', async (_case, response, message) => {
    resetResponse = response;
    renderPage();

    await fillAndSubmit(PASSWORD);

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(message);
    expect(passwordInput()).toHaveValue(PASSWORD);
    expect(confirmationInput()).toHaveValue(PASSWORD);
    expect(callsTo('/auth/logout')).toHaveLength(0);
  });
});
