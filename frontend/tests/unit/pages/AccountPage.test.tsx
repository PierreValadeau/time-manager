import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import AuthProvider from '../../../src/auth/AuthProvider';
import type { Role, User } from '../../../src/auth/auth-context';
import { ToastProvider } from '../../../src/components/ui';
import { queryClient } from '../../../src/lib/queryClient';
import { router as appRouter } from '../../../src/router';
import { expectNoA11yViolations } from '../components/ui/axe';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const noContent = () => new Response(null, { status: 204 });
const apiError = (status: number, code: string, details?: unknown) =>
  json(status, { error: { code, message: code, details } });

let me: User;
// "METHOD /path" -> response
let answers: Record<string, () => Response | Promise<Response>>;
let fetchMock: ReturnType<typeof vi.fn>;

const calls = (method: string, path: string) =>
  fetchMock.mock.calls
    .filter(([url, init]) => init.method === method && url === `/api/v1${path}`)
    .map(([, init]) => (init.body ? JSON.parse(init.body) : undefined));

beforeEach(() => {
  me = {
    id: 'u1',
    firstName: 'Léa',
    lastName: 'Martin',
    email: 'lea@trinity.market',
    phoneNumber: '+33612345678',
    role: 'employee',
  };
  answers = { 'GET /auth/me': () => json(200, me) };
  fetchMock = vi.fn(async (url: string, init: RequestInit) => {
    const answer = answers[`${init.method} ${url.replace('/api/v1', '')}`];
    return answer ? answer() : apiError(404, 'NOT_FOUND');
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  queryClient.clear();
  vi.unstubAllGlobals();
});

// The real routes, to cover the guards, the layout and the redirect
async function renderAccount(role: Role = 'employee') {
  me.role = role;
  const router = createMemoryRouter(appRouter.routes, { initialEntries: ['/mon-compte'] });
  render(
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <ToastProvider>
          <RouterProvider router={router} />
        </ToastProvider>
      </AuthProvider>
    </QueryClientProvider>,
  );
  await screen.findByRole('heading', { level: 1, name: 'Mon compte' });
  // Page content only: without CSS, jsdom shows the desktop and mobile navigations together
  const page = document.querySelector('.account')!;
  return { page, router, user: userEvent.setup() };
}

const field = (name: RegExp) => screen.getByLabelText(name, { selector: 'input' });

async function fill(user: ReturnType<typeof userEvent.setup>, name: RegExp, value: string) {
  await user.clear(field(name));
  if (value) await user.type(field(name), value);
}

describe('profile', () => {
  const save = (user: ReturnType<typeof userEvent.setup>) =>
    user.click(screen.getByRole('button', { name: 'Enregistrer' }));

  it('shows the current values and saves the new ones', async () => {
    answers['PUT /users/u1'] = () => json(200, { ...me, firstName: 'Léna', phoneNumber: '+33699999999' });
    const { page, user } = await renderAccount();
    expect(field(/^Nom/)).toHaveValue('Martin');
    expect(field(/^Téléphone/)).toHaveValue('+33612345678');
    await expectNoA11yViolations(page);

    await fill(user, /^Prénom/, ' Léna ');
    await fill(user, /^Téléphone/, '06 99 99 99 99');
    await save(user);

    expect(await screen.findByText('Informations enregistrées')).toBeInTheDocument();
    expect(calls('PUT', '/users/u1')).toEqual([
      { firstName: 'Léna', lastName: 'Martin', email: 'lea@trinity.market', phoneNumber: '+33699999999' },
    ]);
    // The layout follows without a reload
    expect(screen.getByText('Léna Martin')).toBeInTheDocument();
    expect(field(/^Téléphone/)).toHaveValue('+33699999999');
  });

  it('sends null to clear the phone number', async () => {
    answers['PUT /users/u1'] = () => json(200, { ...me, phoneNumber: null });
    const { user } = await renderAccount();
    await fill(user, /^Téléphone/, '');
    await save(user);
    await waitFor(() => expect(calls('PUT', '/users/u1')).toHaveLength(1));
    expect(calls('PUT', '/users/u1')[0]).toMatchObject({ phoneNumber: null });
  });

  it('refuses invalid values without calling the API and focuses the first one', async () => {
    const { user } = await renderAccount();
    await fill(user, /^Prénom/, '  ');
    await fill(user, /^Email/, 'lea');
    await fill(user, /^Téléphone/, '12');
    await save(user);

    expect(field(/^Prénom/)).toHaveFocus();
    expect(field(/^Prénom/)).toHaveAccessibleDescription('Saisissez votre prénom.');
    expect(field(/^Email/)).toBeInvalid();
    expect(field(/^Téléphone/)).toBeInvalid();
    expect(calls('PUT', '/users/u1')).toEqual([]);
  });

  it('shows a taken email on its field', async () => {
    answers['PUT /users/u1'] = () => apiError(409, 'CONFLICT');
    const { user } = await renderAccount();
    await save(user);
    await waitFor(() => expect(field(/^Email/)).toHaveFocus());
    expect(field(/^Email/)).toHaveAccessibleDescription(/déjà utilisé/);
  });

  it('shows a field refused by the API', async () => {
    answers['PUT /users/u1'] = () =>
      apiError(400, 'VALIDATION_ERROR', [{ field: 'phoneNumber', issue: 'invalid_format' }]);
    const { user } = await renderAccount();
    await save(user);
    await waitFor(() => expect(field(/^Téléphone/)).toHaveFocus());
    expect(field(/^Téléphone/)).toBeInvalid();
  });

  it('does not sign the user back in when the answer comes after a sign-out', async () => {
    let respond!: (response: Response) => void;
    answers['PUT /users/u1'] = () => new Promise<Response>((resolve) => (respond = resolve));
    answers['POST /auth/logout'] = noContent;
    const { router, user } = await renderAccount();
    await save(user);
    await user.click(screen.getAllByRole('button', { name: 'Se déconnecter' })[0]);
    await screen.findByRole('heading', { level: 1, name: 'Connexion' });

    respond(json(200, me));
    await waitFor(() => expect(queryClient.isMutating()).toBe(0));
    expect(queryClient.getQueryData(['auth', 'me'])).toBeNull();
    expect(router.state.location.pathname).toBe('/connexion');
  });

  it('refreshes the untouched fields on opening, so an edit made elsewhere is not overwritten', async () => {
    answers['PUT /users/u1'] = () => json(200, me);
    const stale = { ...me };
    queryClient.setQueryData(['auth', 'me'], stale);
    let respond!: () => void;
    answers['GET /auth/me'] = () =>
      new Promise<Response>((resolve) => (respond = () => resolve(json(200, { ...me, phoneNumber: '+33700000000' }))));
    const { user } = await renderAccount();
    await fill(user, /^Prénom/, 'Léna');
    respond();
    await waitFor(() => expect(field(/^Téléphone/)).toHaveValue('+33700000000'));

    await save(user);
    await waitFor(() => expect(calls('PUT', '/users/u1')).toHaveLength(1));
    expect(calls('PUT', '/users/u1')[0]).toMatchObject({ firstName: 'Léna', phoneNumber: '+33700000000' });
  });

  it('ignores a profile refresh that answers after a save or a sign-out', async () => {
    answers['PUT /users/u1'] = () => json(200, { ...me, firstName: 'Léna' });
    answers['POST /auth/logout'] = noContent;
    queryClient.setQueryData(['auth', 'me'], { ...me });
    const pending: (() => void)[] = [];
    answers['GET /auth/me'] = () =>
      new Promise<Response>((resolve) => pending.push(() => resolve(json(200, me))));
    const { user } = await renderAccount();
    await save(user);
    await screen.findByText('Informations enregistrées');
    pending.splice(0).forEach((answer) => answer());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.getByText('Léna Martin')).toBeInTheDocument();

    void queryClient.refetchQueries({ queryKey: ['auth', 'me'] });
    await waitFor(() => expect(pending).toHaveLength(1));
    await user.click(screen.getAllByRole('button', { name: 'Se déconnecter' })[0]);
    await screen.findByRole('heading', { level: 1, name: 'Connexion' });
    pending[0]();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(queryClient.getQueryData(['auth', 'me'])).toBeNull();
  });

  it('shows the account now signed in by another tab, without data of the previous one', async () => {
    queryClient.setQueryData(['auth', 'me'], { ...me, id: 'u0', firstName: 'Paul' });
    queryClient.setQueryData(['clocks', 'current'], { id: 's1' });
    await renderAccount();
    await waitFor(() => expect(field(/^Prénom/)).toHaveValue('Léa'));
    expect(queryClient.getQueryData(['clocks', 'current'])).toBeUndefined();
  });

  it('explains a save refused because another account is signed in', async () => {
    answers['PUT /users/u1'] = () => apiError(403, 'FORBIDDEN');
    const { user } = await renderAccount();
    await save(user);
    expect(await screen.findByText(/Un autre compte est maintenant connecté/)).toBeInTheDocument();
  });

  it('shows the login page when the session has expired', async () => {
    answers['PUT /users/u1'] = () => apiError(401, 'UNAUTHENTICATED');
    answers['POST /auth/refresh'] = () => apiError(401, 'UNAUTHENTICATED');
    const { user } = await renderAccount();
    await save(user);
    expect(await screen.findByRole('heading', { level: 1, name: 'Connexion' })).toBeInTheDocument();
  });

  it('keeps the typed values when the server fails', async () => {
    answers['PUT /users/u1'] = () => apiError(500, 'INTERNAL_ERROR');
    const { user } = await renderAccount();
    await fill(user, /^Nom/, 'Durand');
    await save(user);
    expect(await screen.findByText(/L’enregistrement a échoué/)).toBeInTheDocument();
    expect(field(/^Nom/)).toHaveValue('Durand');
  });
});

describe('password', () => {
  const NEW_PASSWORD = 'un-mot-de-passe-long';

  async function submit(
    user: ReturnType<typeof userEvent.setup>,
    { current = 'ancien', next = NEW_PASSWORD, confirmation }: { current?: string; next?: string; confirmation?: string } = {},
  ) {
    await fill(user, /^Mot de passe actuel/, current);
    await fill(user, /^Nouveau mot de passe/, next);
    await fill(user, /^Confirmer/, confirmation ?? next);
    await user.click(screen.getByRole('button', { name: 'Changer le mot de passe' }));
  }

  it('changes the password and empties the form', async () => {
    answers['PUT /auth/password'] = noContent;
    const { user } = await renderAccount();
    await submit(user);
    expect(await screen.findByText('Mot de passe modifié')).toBeInTheDocument();
    expect(calls('PUT', '/auth/password')).toEqual([{ currentPassword: 'ancien', newPassword: NEW_PASSWORD }]);
    expect(field(/^Mot de passe actuel/)).toHaveValue('');
    expect(field(/^Nouveau mot de passe/)).toHaveValue('');
    expect(field(/^Confirmer/)).toHaveValue('');
  });

  it.each([
    ['a missing current password', { current: '' }, /^Mot de passe actuel/],
    ['a short new password', { next: 'court' }, /^Nouveau mot de passe/],
    ['a different confirmation', { confirmation: 'autre' }, /^Confirmer/],
  ])('refuses %s without calling the API', async (_case, values, invalidField) => {
    const { user } = await renderAccount();
    await submit(user, values);
    expect(field(invalidField)).toHaveFocus();
    expect(field(invalidField)).toBeInvalid();
    expect(calls('PUT', '/auth/password')).toEqual([]);
  });

  it('shows a wrong current password on its field and stays signed in', async () => {
    answers['PUT /auth/password'] = () =>
      apiError(400, 'VALIDATION_ERROR', [{ field: 'currentPassword', issue: 'incorrect' }]);
    const { user } = await renderAccount();
    await submit(user);
    await waitFor(() => expect(field(/^Mot de passe actuel/)).toHaveFocus());
    expect(field(/^Mot de passe actuel/)).toHaveAccessibleDescription(/incorrect/);
    expect(field(/^Nouveau mot de passe/)).toHaveValue(NEW_PASSWORD);
  });

  it('shows a new password refused by the API on its field', async () => {
    answers['PUT /auth/password'] = () =>
      apiError(400, 'VALIDATION_ERROR', [{ field: 'newPassword', issue: 'too_small' }]);
    const { user } = await renderAccount();
    await submit(user);
    await waitFor(() => expect(field(/^Nouveau mot de passe/)).toHaveFocus());
    expect(field(/^Nouveau mot de passe/)).toBeInvalid();
  });

  it('always offers the forgotten password page', async () => {
    await renderAccount();
    expect(screen.getByRole('link', { name: 'Mot de passe oublié ?' })).toHaveAttribute('href', '/mot-de-passe-oublie');
  });

  it('sends an account without password to the forgotten password page', async () => {
    answers['PUT /auth/password'] = () =>
      apiError(400, 'VALIDATION_ERROR', [{ field: 'currentPassword', issue: 'not_set' }]);
    const { user } = await renderAccount();
    await submit(user);
    expect(await screen.findByRole('link', { name: 'Mot de passe oublié' })).toHaveAttribute(
      'href',
      '/mot-de-passe-oublie',
    );
  });

  it.each([
    [429, 'RATE_LIMITED', /Trop de tentatives/],
    [500, 'INTERNAL_ERROR', /a échoué/],
  ])('explains a %s', async (status, code, message) => {
    answers['PUT /auth/password'] = () => apiError(status, code);
    const { user } = await renderAccount();
    await submit(user);
    expect(await screen.findByText(message)).toBeInTheDocument();
  });
});

describe('deletion', () => {
  const deleteButton = () => screen.getByRole('button', { name: 'Supprimer mon compte' });
  const confirmation = () => screen.getByRole('dialog', { name: 'Supprimer définitivement votre compte ?' });

  it('asks for a confirmation, and cancelling deletes nothing', async () => {
    const { page, user } = await renderAccount();
    await user.click(deleteButton());
    expect(confirmation()).toHaveAccessibleDescription('Cette action est irréversible.');
    await expectNoA11yViolations(page);

    await user.click(within(confirmation()).getByRole('button', { name: 'Annuler' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(calls('DELETE', '/users/u1')).toEqual([]);
  });

  it('deletes the account, then shows the login page without calling logout', async () => {
    answers['DELETE /users/u1'] = noContent;
    const { router, user } = await renderAccount();
    queryClient.setQueryData(['clocks', 'current'], { id: 's1' });
    await user.click(deleteButton());
    await user.click(screen.getByRole('button', { name: 'Confirmer la suppression' }));

    expect(await screen.findByRole('heading', { level: 1, name: 'Connexion' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/connexion');
    expect(router.state.location.state).toBeNull();
    expect(await screen.findByText('Votre compte a été supprimé')).toBeInTheDocument();
    expect(calls('DELETE', '/users/u1')).toHaveLength(1);
    expect(calls('POST', '/auth/logout')).toEqual([]);
    // Nothing of the deleted user stays in the cache
    expect(queryClient.getQueryData(['clocks', 'current'])).toBeUndefined();
  });

  it('cannot be cancelled once the request is sent', async () => {
    let respond!: (res: Response) => void;
    answers['DELETE /users/u1'] = () => new Promise(resolve => (respond = resolve));
    const { user } = await renderAccount();
    await user.click(deleteButton());
    await user.click(screen.getByRole('button', { name: 'Confirmer la suppression' }));
    await user.click(screen.getByRole('button', { name: 'Annuler' }));
    expect(confirmation()).toBeInTheDocument();

    respond(noContent());
    expect(await screen.findByText('Votre compte a été supprimé')).toBeInTheDocument();
  });

  it('tells a manager to hand over their team first', async () => {
    answers['DELETE /users/u1'] = () => apiError(409, 'CONFLICT');
    const { router, user } = await renderAccount('manager');
    await user.click(deleteButton());
    await user.click(screen.getByRole('button', { name: 'Confirmer la suppression' }));
    expect(await screen.findByText(/confiez-la d’abord à un autre manager/)).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/mon-compte');
  });

  it('only ever targets the account on screen, whoever the cookies belong to', async () => {
    answers['DELETE /users/u1'] = () => apiError(403, 'FORBIDDEN');
    const { user } = await renderAccount();
    await user.click(deleteButton());
    await user.click(screen.getByRole('button', { name: 'Confirmer la suppression' }));
    expect(await screen.findByText(/Un autre compte est maintenant connecté/)).toBeInTheDocument();
    expect(calls('DELETE', '/users/me')).toEqual([]);
  });

  it('treats an account already deleted as deleted', async () => {
    answers['DELETE /users/u1'] = () => apiError(404, 'NOT_FOUND');
    const { user } = await renderAccount();
    await user.click(deleteButton());
    await user.click(screen.getByRole('button', { name: 'Confirmer la suppression' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Connexion' })).toBeInTheDocument();
  });

  it('can be retried after a server error', async () => {
    answers['DELETE /users/u1'] = () => apiError(500, 'INTERNAL_ERROR');
    const { user } = await renderAccount();
    await user.click(deleteButton());
    await user.click(screen.getByRole('button', { name: 'Confirmer la suppression' }));
    expect(await screen.findByText(/La suppression a échoué/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirmer la suppression' })).not.toHaveAttribute('aria-disabled');
  });

  it('is not offered to the admin', async () => {
    await renderAccount('admin');
    expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Supprimer mon compte' })).not.toBeInTheDocument();
  });
});

describe('navigation', () => {
  it('opens from the user block of the layout', async () => {
    await renderAccount();
    expect(screen.getByRole('link', { name: /^Mon compte :.*Léa Martin/ })).toHaveAttribute('href', '/mon-compte');
    // A comma between the name and the role, or NVDA reads them as one word
    expect(screen.getByRole('link', { name: /Léa Martin,/ })).toBeInTheDocument();
  });
});
