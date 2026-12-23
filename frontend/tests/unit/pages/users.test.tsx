import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import AuthProvider from '../../../src/auth/AuthProvider';
import type { Role } from '../../../src/auth/auth-context';
import { ToastProvider } from '../../../src/components/ui';
import { queryClient } from '../../../src/lib/queryClient';
import type { ManagedUser } from '../../../src/lib/user-management';
import { router as appRouter } from '../../../src/router';
import { expectNoA11yViolations } from '../components/ui/axe';

type Account = Required<ManagedUser>;

const account = (id: string, firstName: string, role: Role): Account => ({
  id,
  firstName,
  lastName: 'Durand',
  email: `${id}@example.com`,
  phoneNumber: null,
  role,
});

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const noContent = () => new Response(null, { status: 204 });
const apiError = (status: number, code: string, message: string, details?: unknown) =>
  json(status, { error: { code, message, details } });
const refused = (...fields: string[]) =>
  apiError(400, 'VALIDATION_ERROR', 'x', fields.map(field => ({ field, issue: 'invalid' })));

let role: Role;
let accounts: Account[];
let total: number | null;
// "METHOD /path" -> forced response
let overrides: Record<string, () => Response | Promise<Response>>;
let fetchMock: ReturnType<typeof vi.fn>;

const calls = (method: string, part: string) =>
  fetchMock.mock.calls
    .filter(([url, init]) => init.method === method && String(url).includes(part))
    .map(([url, init]) => ({ url: String(url), body: init.body ? JSON.parse(init.body) : undefined }));

// Bruno is in a team of the manager, Lina is not: the API then leaves out her details
const visible = (user: Account): ManagedUser =>
  role === 'admin' || ['me', 'bruno'].includes(user.id)
    ? user
    : { id: user.id, firstName: user.firstName, lastName: user.lastName, role: user.role };

// Small in-memory API: the pages are tested on what they show after a refetch
function answer(url: string, method: string, body: string | undefined): Response | Promise<Response> {
  const [path, query] = url.replace('/api/v1', '').split('?');
  const override = overrides[`${method} ${path}`];
  if (override) return override();
  if (path === '/auth/me') return json(200, account('me', 'Nadia', role));
  if (path === '/users' && method === 'GET') {
    const search = new URLSearchParams(query).get('search')?.toLowerCase() ?? '';
    const data = accounts.filter(user => user.firstName.toLowerCase().includes(search)).map(visible);
    return json(200, { data, meta: { page: 1, limit: 20, total: total ?? data.length } });
  }
  if (path === '/users') {
    const created: Account = { phoneNumber: null, role: 'employee', ...JSON.parse(body!), id: 'new' };
    accounts = [...accounts, created];
    return json(201, visible(created));
  }
  const user = accounts.find(u => u.id === path.split('/')[2]);
  if (!user) return apiError(404, 'NOT_FOUND', 'Utilisateur introuvable');
  if (method === 'PUT') Object.assign(user, JSON.parse(body!));
  if (method === 'DELETE') {
    accounts = accounts.filter(u => u !== user);
    return noContent();
  }
  return json(200, visible(user));
}

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  role = 'manager';
  total = null;
  overrides = {};
  accounts = [
    account('root', 'Ada', 'admin'),
    account('bruno', 'Bruno', 'employee'),
    account('hugo', 'Hugo', 'manager'),
    account('lina', 'Lina', 'employee'),
    account('me', 'Nadia', 'manager'),
  ];
  fetchMock = vi.fn(async (url: string, init: RequestInit) => answer(url, init.method!, init.body as string | undefined));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  queryClient.clear();
  vi.unstubAllGlobals();
});

// The real route table, guards and titles included
function renderApp(path: string) {
  const router = createMemoryRouter(appRouter.routes, { initialEntries: [path] });
  render(
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <ToastProvider>
          <RouterProvider router={router} />
        </ToastProvider>
      </AuthProvider>
    </QueryClientProvider>,
  );
  return router;
}

const click = async (kind: 'button' | 'link', name: string) =>
  userEvent.click(await screen.findByRole(kind, { name }));
const field = (name: string) => screen.findByRole('textbox', { name });
const fill = async (name: string, value: string) => {
  const input = await field(name);
  await userEvent.clear(input);
  await userEvent.type(input, value);
};
const fillIdentity = async () => {
  await fill('Prénom', 'Zoé');
  await fill('Nom', 'Petit');
  await fill('Email professionnel', 'zoe@example.com');
};
const table = () => screen.findByRole('table', { name: 'Liste des utilisateurs' });
const rows = (element: HTMLElement) =>
  within(element).getAllByRole('row').slice(1).map(row => within(row).getAllByRole('cell').map(cell => cell.textContent));
const names = async () => rows(await table()).map(([name]) => name);

describe('User pages: access', () => {
  it.each(['/utilisateurs', '/utilisateurs/nouveau', '/utilisateurs/bruno/modifier'])(
    'refuses %s to an employee, without calling the API',
    async path => {
      role = 'employee';
      renderApp(path);
      expect(await screen.findByText('Vous n’avez pas accès à cette page.')).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Utilisateurs' })).not.toBeInTheDocument();
      expect(calls('GET', '/users')).toEqual([]);
    },
  );
});

describe('User list', () => {
  it('only offers a manager to edit the employees of their teams', async () => {
    renderApp('/utilisateurs');

    expect(rows(await table())).toEqual([
      ['Ada Durand', '-', 'Administrateur', '-'],
      ['Bruno Durand', 'bruno@example.com', 'Employé', 'Modifier'],
      ['Hugo Durand', '-', 'Manager', '-'],
      ['Lina Durand', '-', 'Employé', '-'],
      ['Nadia Durand (vous)', 'me@example.com', 'Manager', 'Mon compte'],
    ]);
    expect(screen.getByRole('link', { name: 'Modifier Bruno Durand' })).toHaveAttribute('href', '/utilisateurs/bruno/modifier');
    expect(screen.getByText('5 utilisateurs trouvés')).toHaveAttribute('role', 'status');
    expect(screen.getByRole('link', { name: 'Utilisateurs' })).toHaveAttribute('href', '/utilisateurs');
    await expectNoA11yViolations(screen.getByRole('main'));
  });

  it('offers the admin to edit everyone else', async () => {
    role = 'admin';
    renderApp('/utilisateurs');
    expect(rows(await table()).map(row => row.at(-1))).toEqual(['Modifier', 'Modifier', 'Modifier', 'Modifier', 'Mon compte']);
  });

  it('keeps the page and the search in the URL, a new search going back to page 1', async () => {
    total = 45;
    const router = renderApp('/utilisateurs');
    await click('button', 'Suivant');
    expect(router.state.location.search).toBe('?page=2');
    await waitFor(() => expect(calls('GET', '/users?').at(-1)?.url).toBe('/api/v1/users?page=2&limit=20'));
    expect(screen.getByText('Page 2 sur 3')).toHaveAttribute('role', 'status');

    const input = screen.getByRole('searchbox', { name: 'Rechercher un utilisateur' });
    await userEvent.type(input, ' bru {Enter}');
    expect(router.state.location.search).toBe('?recherche=bru');
    await waitFor(() => expect(calls('GET', '/users?').at(-1)?.url).toBe('/api/v1/users?page=1&limit=20&search=bru'));
    expect(input).toHaveFocus();
  });

  it('announces and explains a search without result', async () => {
    renderApp('/utilisateurs?recherche=zzz');
    const texts = await screen.findAllByText('Aucun utilisateur ne correspond à « zzz ».');
    // Once in the table, once in the live region
    expect(texts).toHaveLength(2);
    expect(texts.some(text => text.getAttribute('role') === 'status')).toBe(true);
  });

  it('explains an empty list and a page past the end', async () => {
    accounts = [];
    const router = renderApp('/utilisateurs');
    expect(await screen.findAllByText('Aucun utilisateur pour l’instant.')).toHaveLength(2);
    total = 2;
    await act(() => router.navigate('/utilisateurs?page=5'));
    // The live region says the same as the table, not "no result"
    const texts = await screen.findAllByText('Cette page de la liste n’existe pas ou plus.');
    expect(texts.some(text => text.getAttribute('role') === 'status')).toBe(true);
  });

  it('offers to retry when the list cannot be loaded', async () => {
    overrides['GET /users'] = () => apiError(429, 'RATE_LIMITED', 'x');
    renderApp('/utilisateurs');
    expect(await screen.findByText('Impossible de charger les utilisateurs.')).toBeInTheDocument();
    overrides = {};
    await click('button', 'Réessayer');
    expect(await screen.findByRole('link', { name: 'Modifier Bruno Durand' })).toBeInTheDocument();
  });
});

describe('User creation', () => {
  it('shows an error on each invalid field and focuses the first one', async () => {
    renderApp('/utilisateurs/nouveau');
    await fill('Téléphone', '123');
    await click('button', 'Créer le compte');

    expect(await field('Prénom')).toHaveFocus();
    expect(await field('Prénom')).toBeInvalid();
    expect(await field('Prénom')).toHaveAccessibleDescription('Saisissez le prénom.');
    expect(await field('Nom')).toHaveAccessibleDescription('Saisissez le nom.');
    expect(await field('Email professionnel')).toHaveAccessibleDescription(/Saisissez l’email\.$/);
    expect(await field('Téléphone')).toHaveAccessibleDescription(/Saisissez un numéro valide/);
    expect(calls('POST', '/users')).toEqual([]);
    await expectNoA11yViolations(screen.getByRole('main'));

    await fill('Prénom', 'Zoé');
    await fill('Nom', 'Petit');
    await fill('Email professionnel', 'zoe');
    await click('button', 'Créer le compte');
    expect(await field('Prénom')).not.toHaveAttribute('aria-invalid');
    expect(await field('Email professionnel')).toHaveFocus();
    expect(await field('Email professionnel')).toHaveAccessibleDescription(/Saisissez un email valide/);
  });

  it('creates an employee for a manager, then shows it in the list', async () => {
    const router = renderApp('/utilisateurs/nouveau');
    await fillIdentity();
    // Only the admin chooses the role
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    const note = screen.getByText(/Ajoutez-le ensuite à une de vos équipes/);
    // Before the first field, so a screen reader meets it before the submit button
    expect(note.compareDocumentPosition(await field('Prénom')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await click('button', 'Créer le compte');

    expect(await screen.findByText('Compte de Zoé Petit créé')).toBeInTheDocument();
    // The API refuses a null phone number on a creation, and a role other than employee from a manager
    expect(calls('POST', '/users')).toEqual([
      { url: '/api/v1/users', body: { firstName: 'Zoé', lastName: 'Petit', email: 'zoe@example.com' } },
    ]);
    expect(router.state.location.pathname).toBe('/utilisateurs');
    expect(await names()).toContain('Zoé Petit');
  });

  it('lets the admin create a manager, with a phone number', async () => {
    role = 'admin';
    renderApp('/utilisateurs/nouveau');
    await fillIdentity();
    await fill('Téléphone', '06 12 34 56 78');
    const roles = screen.getByRole('combobox', { name: 'Rôle' });
    expect(within(roles).getAllByRole('option').map(option => option.textContent)).toEqual(['Employé', 'Manager']);
    await userEvent.selectOptions(roles, 'Manager');
    await click('button', 'Créer le compte');

    await screen.findByText('Compte de Zoé Petit créé');
    expect(calls('POST', '/users')[0].body).toMatchObject({ phoneNumber: '+33612345678', role: 'manager' });
  });

  it.each([
    ['an email already used', () => apiError(409, 'CONFLICT', 'x'), 'Email professionnel', /déjà utilisé par un autre compte/],
    ['a field refused by the API', () => refused('lastName', 'email'), 'Nom', /100 caractères au plus/],
  ])('shows %s on its field', async (_, response, name, message) => {
    overrides['POST /users'] = response;
    renderApp('/utilisateurs/nouveau');
    await fillIdentity();
    await click('button', 'Créer le compte');

    await waitFor(() => expect(screen.getByRole('textbox', { name })).toHaveAccessibleDescription(message));
    expect(await field(name)).toHaveFocus();
    // Nothing typed is lost
    expect(await field('Prénom')).toHaveValue('Zoé');
  });

  it.each([
    ['a refusal', () => apiError(403, 'FORBIDDEN', 'Droits insuffisants pour cette action'), 'Droits insuffisants pour cette action'],
    ['a server error', () => apiError(500, 'INTERNAL_ERROR', 'x'), 'L’enregistrement a échoué. Réessayez.'],
    ['a network failure', () => Promise.reject(new TypeError('Failed to fetch')), 'L’enregistrement a échoué. Réessayez.'],
  ])('explains %s in the form', async (_, response, message) => {
    overrides['POST /users'] = response;
    renderApp('/utilisateurs/nouveau');
    await fillIdentity();
    await click('button', 'Créer le compte');
    expect(await screen.findByText(message)).toBeInTheDocument();
  });
});

describe('User edition', () => {
  it('updates the account without sending a role for a manager', async () => {
    accounts[1].phoneNumber = '+33612345678';
    const router = renderApp('/utilisateurs/bruno/modifier');
    expect(await field('Prénom')).toHaveValue('Bruno');
    await expectNoA11yViolations(screen.getByRole('main'));
    await fill('Prénom', 'Bruno-Marie');
    await userEvent.clear(await field('Téléphone'));
    await click('button', 'Enregistrer');

    expect(await screen.findByText('Compte de Bruno-Marie Durand modifié')).toBeInTheDocument();
    expect(calls('PUT', '/users/bruno')[0].body).toEqual({
      firstName: 'Bruno-Marie',
      lastName: 'Durand',
      email: 'bruno@example.com',
      phoneNumber: null,
    });
    expect(router.state.location.pathname).toBe('/utilisateurs');
    expect(await screen.findByRole('link', { name: 'Modifier Bruno-Marie Durand' })).toBeInTheDocument();
  });

  it('warns the admin before a manager becomes an employee', async () => {
    role = 'admin';
    renderApp('/utilisateurs/hugo/modifier');
    const roles = await screen.findByRole('combobox', { name: 'Rôle' });
    expect(roles).toHaveValue('manager');
    await userEvent.selectOptions(roles, 'Employé');
    expect(roles).toHaveAccessibleDescription(/confiez-la d’abord à un autre manager/);
    await click('button', 'Enregistrer');
    await screen.findByText('Compte de Hugo Durand modifié');
    expect(calls('PUT', '/users/hugo')[0].body.role).toBe('employee');
  });

  it('shows the 409 of a manager who still manages a team on the role field', async () => {
    role = 'admin';
    overrides['PUT /users/hugo'] = () =>
      apiError(409, 'CONFLICT', 'x', [{ field: 'role', issue: 'manages_team' }]);
    const router = renderApp('/utilisateurs/hugo/modifier');
    const roles = await screen.findByRole('combobox', { name: 'Rôle' });
    await userEvent.selectOptions(roles, 'Employé');
    await click('button', 'Enregistrer');

    await waitFor(() => expect(roles).toHaveAccessibleDescription(/gère encore une équipe/));
    expect(roles).toHaveFocus();
    // Not mistaken for the email 409
    expect(await field('Email professionnel')).not.toHaveAccessibleDescription(/déjà utilisé/);
    expect(router.state.location.pathname).toBe('/utilisateurs/hugo/modifier');
  });

  it('keeps the role of an admin account and never offers to delete it', async () => {
    role = 'admin';
    renderApp('/utilisateurs/root/modifier');
    await fill('Prénom', 'Adèle');
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Supprimer' })).not.toBeInTheDocument();
    await click('button', 'Enregistrer');
    await screen.findByText('Compte de Adèle Durand modifié');
    expect(calls('PUT', '/users/root')[0].body).not.toHaveProperty('role');
  });

  it.each(['lina', 'hugo', 'root'])('shows neither the form nor the deletion to a manager for %s', async id => {
    renderApp(`/utilisateurs/${id}/modifier`);
    expect(await screen.findByText('Vous ne pouvez modifier que les employés de vos équipes.')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Supprimer' })).not.toBeInTheDocument();
  });

  it('sends the signed-in user to their account page', async () => {
    const router = renderApp('/utilisateurs/me/modifier');
    await waitFor(() => expect(router.state.location.pathname).toBe('/mon-compte'));
  });

  it.each([
    [404, 'Ce compte n’existe pas ou a été supprimé.'],
    [400, 'Ce compte n’existe pas ou a été supprimé.'],
    [403, 'Vous n’avez pas accès à ce compte.'],
    [429, 'Impossible de charger le compte.'],
  ])('explains a %i on the account', async (status, message) => {
    overrides['GET /users/bruno'] = () => apiError(status, 'ERROR', 'x');
    renderApp('/utilisateurs/bruno/modifier');
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Retour aux utilisateurs' })).toBeInTheDocument();
  });
});

describe('User deletion', () => {
  it('asks for a confirmation, which can be cancelled', async () => {
    renderApp('/utilisateurs/bruno/modifier');
    await click('button', 'Supprimer');
    expect(screen.getByRole('group', { name: /Supprimer définitivement le compte de Bruno Durand/ })).toHaveFocus();
    await expectNoA11yViolations(screen.getByRole('main'));

    await click('button', 'Annuler');
    expect(screen.queryByRole('group')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Supprimer' })).toHaveFocus();
    expect(calls('DELETE', '/users')).toEqual([]);
  });

  it('keeps "Annuler" blocked but not busy while the deletion runs', async () => {
    overrides['DELETE /users/bruno'] = () => new Promise<Response>(() => {});
    renderApp('/utilisateurs/bruno/modifier');
    await click('button', 'Supprimer');
    await click('button', 'Confirmer la suppression');

    const cancel = screen.getByRole('button', { name: 'Annuler' });
    await waitFor(() => expect(cancel).toHaveAttribute('aria-disabled', 'true'));
    expect(cancel).not.toHaveAttribute('aria-busy');
    expect(screen.getByRole('button', { name: 'Confirmer la suppression' })).toHaveAttribute('aria-busy', 'true');
  });

  it('deletes the account, then refreshes the list', async () => {
    const router = renderApp('/utilisateurs');
    await click('link', 'Modifier Bruno Durand');
    await click('button', 'Supprimer');
    await click('button', 'Confirmer la suppression');

    expect(await screen.findByText('Compte de Bruno Durand supprimé')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/utilisateurs');
    await waitFor(async () => expect(await names()).not.toContain('Bruno Durand'));
    // The deleted account is not asked for again
    expect(calls('GET', '/users/bruno')).toHaveLength(1);
  });

  it('tells the admin to hand the team over first when the manager still has one', async () => {
    role = 'admin';
    overrides['DELETE /users/hugo'] = () => apiError(409, 'CONFLICT', 'x');
    const router = renderApp('/utilisateurs/hugo/modifier');
    await click('button', 'Supprimer');
    await click('button', 'Confirmer la suppression');

    const message = await screen.findByText(/Ce compte gère encore une équipe/);
    expect(message).toHaveTextContent('Confiez-la d’abord à un autre manager');
    expect(within(message).getByRole('link', { name: 'Équipes' })).toHaveAttribute('href', '/equipes');
    expect(router.state.location.pathname).toBe('/utilisateurs/hugo/modifier');
  });

  it('explains a refusal, when the employee has left the team meanwhile', async () => {
    overrides['DELETE /users/bruno'] = () => apiError(403, 'FORBIDDEN', 'Droits insuffisants pour cette action');
    renderApp('/utilisateurs/bruno/modifier');
    await click('button', 'Supprimer');
    await click('button', 'Confirmer la suppression');
    expect(await screen.findByText('Droits insuffisants pour cette action')).toBeInTheDocument();
  });

  it('treats an account already deleted by someone else as done', async () => {
    overrides['DELETE /users/bruno'] = () => apiError(404, 'NOT_FOUND', 'Utilisateur introuvable');
    const router = renderApp('/utilisateurs/bruno/modifier');
    await click('button', 'Supprimer');
    await click('button', 'Confirmer la suppression');
    await waitFor(() => expect(router.state.location.pathname).toBe('/utilisateurs'));
  });
});
