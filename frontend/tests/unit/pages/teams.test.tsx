import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import AuthProvider from '../../../src/auth/AuthProvider';
import type { Role, User } from '../../../src/auth/auth-context';
import { ToastProvider } from '../../../src/components/ui';
import { queryClient } from '../../../src/lib/queryClient';
import type { Person } from '../../../src/lib/team';
import type { Team, UserListItem } from '../../../src/lib/team-management';
import { router as appRouter } from '../../../src/router';
import { expectNoA11yViolations } from '../components/ui/axe';

const person = (id: string, firstName: string): Person => ({ id, firstName, lastName: 'Durand' });
const ME = person('me', 'Nadia');
const OTHER = person('other', 'Hugo');
const BRUNO = person('bruno', 'Bruno');
const LINA = person('lina', 'Lina');

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const noContent = () => new Response(null, { status: 204 });
const apiError = (status: number, code: string, message: string, details?: unknown) =>
  json(status, { error: { code, message, details } });

const defaultOptions = queryClient.getDefaultOptions();

let role: Role;
let teams: Team[];
let total: number | null;
let users: UserListItem[];
// "METHOD /path" -> forced response
let overrides: Record<string, () => Response | Promise<Response>>;
let fetchMock: ReturnType<typeof vi.fn>;

const calls = (method: string, part: string) =>
  fetchMock.mock.calls
    .filter(([url, init]) => init.method === method && String(url).includes(part))
    .map(([url, init]) => ({ url: String(url), body: init.body ? JSON.parse(init.body) : undefined }));

// Small in-memory API: the pages are tested on what they show after a refetch
function answer(url: string, method: string, body: string | undefined): Response | Promise<Response> {
  const [path, query] = url.replace('/api/v1', '').split('?');
  const override = overrides[`${method} ${path}`];
  if (override) return override();
  if (path === '/auth/me') return json(200, { ...ME, email: 'nadia@trinity.market', role } satisfies User);
  if (path === '/users') {
    const params = new URLSearchParams(query);
    const data = users.filter(u => !params.has('role') || u.role === params.get('role'));
    return json(200, { data, meta: { page: 1, limit: 10, total: data.length } });
  }
  if (path === '/teams' && method === 'GET') {
    const data = teams.map(({ members, ...team }) => ({ ...team, memberCount: members.length }));
    return json(200, { data, meta: { page: 1, limit: 20, total: total ?? data.length } });
  }
  const withManager = () => {
    const { managerId, ...rest } = JSON.parse(body!);
    return { ...rest, manager: [ME, OTHER].find(p => p.id === managerId)! };
  };
  if (path === '/teams') {
    const created: Team = { id: 'team-new', members: [], ...withManager() };
    teams = [...teams, created];
    return json(201, created);
  }
  const [, , id, , userId] = path.split('/');
  const team = teams.find(t => t.id === id);
  if (!team) return apiError(404, 'NOT_FOUND', 'Équipe introuvable');
  if (userId) {
    team.members = team.members.filter(m => m.id !== userId);
    if (method === 'PUT') team.members.push(users.find(u => u.id === userId)!);
    return noContent();
  }
  if (method === 'PUT') Object.assign(team, withManager());
  if (method === 'DELETE') {
    teams = teams.filter(t => t !== team);
    return noContent();
  }
  return json(200, team);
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
  teams = [
    { id: 'team-a', name: 'Logistique', description: 'Quai nord', breakMinutes: 60, manager: ME, members: [BRUNO] },
    { id: 'team-b', name: 'Ventes', description: null, breakMinutes: null, manager: OTHER, members: [BRUNO, LINA] },
  ];
  users = [
    { ...BRUNO, role: 'employee' },
    { ...LINA, role: 'employee' },
    { ...OTHER, role: 'manager' },
    { ...person('root', 'Ada'), role: 'admin' },
  ];
  fetchMock = vi.fn(async (url: string, init: RequestInit) => answer(url, init.method!, init.body as string | undefined));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  queryClient.clear();
  queryClient.setDefaultOptions(defaultOptions);
  vi.unstubAllGlobals();
});

// The real route table, guards and titles included
function renderApp(path: string) {
  const router = createMemoryRouter(appRouter.routes, { initialEntries: [path] });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <ToastProvider>
          <RouterProvider router={router} />
        </ToastProvider>
      </AuthProvider>
    </QueryClientProvider>,
  );
  return { router, ...view };
}

const click = async (kind: 'button' | 'link', name: string) =>
  userEvent.click(await screen.findByRole(kind, { name }));
const rows = (table: HTMLElement) =>
  within(table).getAllByRole('row').slice(1).map(row => within(row).getAllByRole('cell').map(cell => cell.textContent));
const membersTable = () => screen.findByRole('table', { name: 'Membres de l’équipe' });
const nameField = () => screen.findByRole('textbox', { name: 'Nom' });

describe('Team list', () => {
  it('lists the teams with their manager and size, and offers the creation to a manager', async () => {
    renderApp('/equipes');
    const table = await screen.findByRole('table', { name: 'Liste des équipes' });

    expect(rows(table)).toEqual([
      ['Logistique', 'Nadia Durand (vous)', '1'],
      ['Ventes', 'Hugo Durand', '2'],
    ]);
    expect(within(table).getByRole('link', { name: 'Ventes' })).toHaveAttribute('href', '/equipes/team-b');
    expect(screen.getByRole('link', { name: 'Nouvelle équipe' })).toBeInTheDocument();
    await expectNoA11yViolations(screen.getByRole('main'));
  });

  it('hides the creation from an employee and explains an empty list', async () => {
    role = 'employee';
    teams = [];
    renderApp('/equipes');
    expect(await screen.findByText('Vous ne faites partie d’aucune équipe pour l’instant.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Nouvelle équipe' })).not.toBeInTheDocument();
  });

  it('keeps the page and the search in the URL, a new search going back to page 1', async () => {
    total = 45;
    const { router } = renderApp('/equipes');
    await click('button', 'Suivant');
    expect(router.state.location.search).toBe('?page=2');
    await waitFor(() => expect(calls('GET', '/teams?').at(-1)?.url).toBe('/api/v1/teams?page=2&limit=20'));

    await userEvent.type(screen.getByRole('searchbox'), ' vent {Enter}');
    expect(router.state.location.search).toBe('?recherche=vent');
    await waitFor(() => expect(calls('GET', '/teams?').at(-1)?.url).toBe('/api/v1/teams?page=1&limit=20&search=vent'));
  });

  it('keeps the focus in the search field, which follows the browser history', async () => {
    const { router } = renderApp('/equipes');
    const input = await screen.findByRole('searchbox');
    await userEvent.type(input, 'vent{Enter}');
    await waitFor(() => expect(router.state.location.search).toBe('?recherche=vent'));
    expect(input).toHaveFocus();

    await act(() => router.navigate(-1));
    await waitFor(() => expect(screen.getByRole('searchbox')).toHaveValue(''));
  });

  it('announces the number of teams found', async () => {
    renderApp('/equipes');
    expect(await screen.findByText('2 équipes trouvées')).toHaveAttribute('role', 'status');

    teams = teams.slice(0, 1);
    await userEvent.type(screen.getByRole('searchbox'), 'log{Enter}');
    expect(await screen.findByText('1 équipe trouvée')).toHaveAttribute('role', 'status');

    teams = [];
    await userEvent.type(screen.getByRole('searchbox'), 'xyz{Enter}');
    expect(await screen.findByText('Aucune équipe trouvée')).toHaveAttribute('role', 'status');
  });

  it('does not claim that a search still running found nothing', async () => {
    const all = teams;
    teams = [];
    renderApp('/equipes?recherche=xyz');
    expect(await screen.findByText('Aucune équipe ne correspond à « xyz ».')).toBeInTheDocument();

    let respond!: () => void;
    overrides['GET /teams'] = () =>
      new Promise(resolve => {
        respond = () => resolve(json(200, { data: all.map(t => ({ ...t, memberCount: 1 })), meta: { page: 1, limit: 20, total: 2 } }));
      });
    await userEvent.clear(screen.getByRole('searchbox'));
    await userEvent.type(screen.getByRole('searchbox'), 'vent{Enter}');
    expect(await screen.findByText('Chargement des équipes…')).toBeInTheDocument();
    expect(screen.queryByText(/ne correspond à/)).not.toBeInTheDocument();
    respond();
    expect(await screen.findByRole('link', { name: 'Ventes' })).toBeInTheDocument();
  });

  it('does not claim there are no teams on a page past the end', async () => {
    teams = [];
    total = 2;
    renderApp('/equipes?page=5');
    expect(await screen.findByText('Cette page de la liste n’existe pas ou plus.')).toBeInTheDocument();
  });

  it('offers to retry when the list cannot be loaded', async () => {
    overrides['GET /teams'] = () => apiError(400, 'VALIDATION_ERROR', 'x');
    renderApp('/equipes');
    expect(await screen.findByText('Impossible de charger les équipes.')).toBeInTheDocument();
    overrides = {};
    await click('button', 'Réessayer');
    expect(await screen.findByRole('link', { name: 'Ventes' })).toBeInTheDocument();
  });
});

describe('Team detail', () => {
  it.each([
    ['an employee', 'employee', 'team-a'],
    ['the manager of another team', 'manager', 'team-b'],
  ] as const)('is read-only for %s', async (_who, viewer, id) => {
    role = viewer;
    renderApp(`/equipes/${id}`);
    expect(await membersTable()).toBeInTheDocument();
    const main = within(screen.getByRole('main'));
    for (const name of [/Supprimer/, /Retirer/, /Rechercher/]) {
      expect(main.queryByRole('button', { name })).not.toBeInTheDocument();
    }
    expect(main.queryByRole('link', { name: 'Modifier' })).not.toBeInTheDocument();
  });

  it('gives every action to the admin on any team', async () => {
    role = 'admin';
    renderApp('/equipes/team-b');
    expect(await screen.findByRole('button', { name: 'Supprimer' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Modifier' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retirer Lina Durand' })).toBeInTheDocument();
    await expectNoA11yViolations(screen.getByRole('main'));
  });

  it('explains a missing team and a forbidden one', async () => {
    const missing = renderApp('/equipes/unknown');
    expect(await screen.findByText('Cette équipe n’existe pas ou a été supprimée.')).toBeInTheDocument();
    missing.unmount();

    overrides['GET /teams/team-b'] = () => apiError(403, 'FORBIDDEN', 'x');
    renderApp('/equipes/team-b');
    expect(await screen.findByText('Vous ne faites pas partie de cette équipe.')).toBeInTheDocument();
  });

  it('removes a member, then keeps the focus on the section', async () => {
    renderApp('/equipes/team-a');
    await click('button', 'Retirer Bruno Durand');

    const heading = await screen.findByRole('heading', { name: 'Membres (0)' });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(calls('DELETE', '/').map(c => c.url)).toEqual(['/api/v1/teams/team-a/members/bruno']);
    expect(screen.getByText('Bruno Durand ne fait plus partie de l’équipe')).toBeInTheDocument();
  });

  it('searches users and adds one, without offering members or the admin', async () => {
    renderApp('/equipes/team-a');
    const input = await screen.findByRole('searchbox', { name: 'Rechercher un utilisateur' });
    await userEvent.type(input, 'durand{Enter}');

    expect(await screen.findByText('Déjà membre')).toBeInTheDocument();
    for (const alert of screen.getAllByRole('alert')) expect(alert).toBeEmptyDOMElement();
    expect(screen.queryByText(/Ada/)).not.toBeInTheDocument();
    expect(calls('GET', 'search=').map(c => c.url)).toEqual(['/api/v1/users?search=durand&limit=10']);

    await click('button', 'Ajouter Lina Durand');
    expect(await screen.findByRole('heading', { name: 'Membres (2)' })).toBeInTheDocument();
    expect(calls('PUT', '/').map(c => c.url)).toEqual(['/api/v1/teams/team-a/members/lina']);
    await waitFor(() => expect(input).toHaveFocus());
  });

  it('refreshes the member count of the list after a removal', async () => {
    renderApp('/equipes');
    await click('link', 'Logistique');
    expect(screen.getAllByRole('link', { name: 'Équipes' })[0]).toHaveAttribute('aria-current', 'page');
    expect(screen.getAllByRole('link', { name: 'Mon équipe' })[0]).not.toHaveAttribute('aria-current');
    await click('button', 'Retirer Bruno Durand');
    await screen.findByRole('heading', { name: 'Membres (0)' });

    await click('link', 'Retour aux équipes');
    const table = await screen.findByRole('table', { name: 'Liste des équipes' });
    await waitFor(() => expect(rows(table)[0]).toEqual(['Logistique', 'Nadia Durand (vous)', '0']));
  });

  it('shows the API message when a member cannot be added', async () => {
    overrides['PUT /teams/team-a/members/lina'] = () => apiError(404, 'NOT_FOUND', 'Utilisateur introuvable');
    renderApp('/equipes/team-a');
    await userEvent.type(await screen.findByRole('searchbox'), 'lina{Enter}');
    await click('button', 'Ajouter Lina Durand');
    expect(await screen.findByText('Utilisateur introuvable')).toBeInTheDocument();

    // A new search starts clean
    await userEvent.type(screen.getByRole('searchbox'), 'x{Enter}');
    await waitFor(() => expect(screen.queryByText('Utilisateur introuvable')).not.toBeInTheDocument());
  });
});

describe('Team deletion', () => {
  it('asks for a confirmation and deletes nothing when cancelled', async () => {
    renderApp('/equipes/team-a');
    await click('button', 'Supprimer');
    expect(screen.getByRole('group', { name: /Supprimer définitivement l’équipe « Logistique »/ })).toHaveFocus();

    const group = within(screen.getByRole('group', { name: /Supprimer/ }));
    await userEvent.click(group.getByRole('button', { name: 'Annuler' }));
    expect(screen.getByRole('button', { name: 'Supprimer' })).toHaveFocus();
    expect(calls('DELETE', '/')).toEqual([]);
  });

  it('deletes the team, returns to a fresh list and never refetches the deleted team', async () => {
    const { router } = renderApp('/equipes');
    await click('link', 'Logistique');
    await click('button', 'Supprimer');
    await click('button', 'Confirmer la suppression');

    expect(await screen.findByText('Équipe Logistique supprimée')).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'Ventes' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/equipes');
    expect(screen.queryByRole('link', { name: 'Logistique' })).not.toBeInTheDocument();
    expect(calls('GET', '/teams/team-a')).toHaveLength(1);
  });

  it('cannot be cancelled once the request is sent', async () => {
    let respond!: (res: Response) => void;
    overrides['DELETE /teams/team-a'] = () => new Promise(resolve => (respond = resolve));
    renderApp('/equipes/team-a');
    await click('button', 'Supprimer');
    await click('button', 'Confirmer la suppression');
    const group = () => screen.queryByRole('group', { name: /Supprimer définitivement/ });
    await click('button', 'Annuler');
    expect(group()).toBeInTheDocument();
    await click('button', 'Supprimer');
    expect(group()).toBeInTheDocument();

    respond(noContent());
    expect(await screen.findByText('Équipe Logistique supprimée')).toBeInTheDocument();
  });

  it('brings the focus back to the open confirmation', async () => {
    renderApp('/equipes/team-a');
    await click('button', 'Supprimer');
    await click('button', 'Supprimer');
    expect(screen.getByRole('group', { name: /Supprimer définitivement/ })).toHaveFocus();
  });

  it('does not pull back a user who left before the answer, and refreshes their list', async () => {
    let respond!: () => void;
    overrides['DELETE /teams/team-a'] = () =>
      new Promise(resolve => {
        respond = () => {
          teams = teams.filter(t => t.id !== 'team-a');
          resolve(noContent());
        };
      });
    const { router } = renderApp('/equipes/team-a');
    await click('button', 'Supprimer');
    await click('button', 'Confirmer la suppression');
    await act(() => router.navigate('/equipes?recherche=o'));
    expect(await screen.findByRole('link', { name: 'Logistique' })).toBeInTheDocument();

    respond();
    expect(await screen.findByText('Équipe Logistique supprimée')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Logistique' })).not.toBeInTheDocument());
    expect(router.state.location.search).toBe('?recherche=o');
  });

  it('stays on the page when the deletion fails', async () => {
    overrides['DELETE /teams/team-a'] = () => apiError(500, 'INTERNAL_ERROR', 'x');
    renderApp('/equipes/team-a');
    await click('button', 'Supprimer');
    await click('button', 'Confirmer la suppression');
    expect(await screen.findByText('La suppression a échoué. Réessayez.')).toBeInTheDocument();
  });
});

describe('Team form', () => {
  it('creates a team managed by its creator by default, then opens it', async () => {
    const { router } = renderApp('/equipes/nouvelle');
    await userEvent.type(await nameField(), '  Accueil ');
    expect(screen.getByRole('combobox', { name: 'Manager' })).toHaveValue('me');
    await expectNoA11yViolations(screen.getByRole('main'));
    await click('button', 'Créer l’équipe');

    expect(await screen.findByRole('heading', { level: 2, name: 'Accueil' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/equipes/team-new');
    expect(calls('POST', '/teams')).toEqual([
      { url: '/api/v1/teams', body: { name: 'Accueil', description: null, managerId: 'me', breakMinutes: null } },
    ]);
  });

  it('requires a name, and a manager from the admin, before calling the API', async () => {
    role = 'admin';
    renderApp('/equipes/nouvelle');
    await click('button', 'Créer l’équipe');
    expect(await nameField()).toHaveFocus();
    expect(await nameField()).toHaveAccessibleDescription('Indiquez le nom de l’équipe.');
    expect(screen.getByRole('combobox', { name: 'Manager' })).toHaveAccessibleDescription(
      'Choisissez le manager de l’équipe.',
    );
    expect(calls('POST', '/teams')).toEqual([]);
  });

  it('shows a taken name and an inactive manager on their fields', async () => {
    overrides['PUT /teams/team-a'] = () => apiError(409, 'CONFLICT', 'Une équipe avec ce nom existe déjà');
    renderApp('/equipes/team-a/modifier');
    await click('button', 'Enregistrer');
    await waitFor(async () =>
      expect(await nameField()).toHaveAccessibleDescription('Une équipe avec ce nom existe déjà'),
    );

    overrides['PUT /teams/team-a'] = () =>
      apiError(400, 'VALIDATION_ERROR', 'x', [{ field: 'managerId', issue: 'invalid' }]);
    await click('button', 'Enregistrer');
    const manager = screen.getByRole('combobox', { name: 'Manager' });
    await waitFor(() => expect(manager).toHaveAccessibleDescription('Choisissez un manager dont le compte est actif.'));
    expect(manager).toHaveFocus();
  });

  it('warns before giving the team away, then shows it read-only', async () => {
    const { router } = renderApp('/equipes/team-a/modifier');
    const manager = await screen.findByRole('combobox', { name: 'Manager' });
    await within(manager).findByRole('option', { name: 'Hugo Durand' });
    await userEvent.selectOptions(manager, 'other');
    expect(manager).toHaveAccessibleDescription(/vous ne le pourrez plus/);
    await click('button', 'Enregistrer');

    expect(await screen.findByText('Équipe Logistique modifiée')).toBeInTheDocument();
    expect(await screen.findByText('Manager : Hugo Durand')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/equipes/team-a');
    expect(screen.queryByRole('button', { name: 'Supprimer' })).not.toBeInTheDocument();
    expect(calls('PUT', '/teams')[0].body).toEqual({
      name: 'Logistique',
      description: 'Quai nord',
      managerId: 'other',
      breakMinutes: 60,
    });
  });

  it('changes the lunch break and shows it in the detail', async () => {
    renderApp('/equipes/team-a/modifier');
    const pause = await screen.findByRole('combobox', { name: 'Pause méridienne' });
    expect(pause).toHaveValue('60');
    await userEvent.selectOptions(pause, '2h00');
    await click('button', 'Enregistrer');
    expect(await screen.findByText('Pause méridienne : 2h00')).toBeInTheDocument();
    expect(calls('PUT', '/teams')[0].body).toMatchObject({ breakMinutes: 120 });
  });

  it('removes the lunch break, and keeps an unusual duration selectable', async () => {
    teams[0] = { ...teams[0], breakMinutes: 50 };
    renderApp('/equipes/team-a/modifier');
    const pause = await screen.findByRole('combobox', { name: 'Pause méridienne' });
    expect(within(pause).getByRole('option', { name: '0h50' })).toBeInTheDocument();
    await userEvent.selectOptions(pause, 'Aucune déduction');
    await click('button', 'Enregistrer');
    expect(await screen.findByText('Pause méridienne : aucune déduction automatique')).toBeInTheDocument();
    expect(calls('PUT', '/teams')[0].body).toMatchObject({ breakMinutes: null });
  });

  it('shows the new name in the detail and in the list', async () => {
    renderApp('/equipes');
    await click('link', 'Logistique');
    await click('link', 'Modifier');
    await userEvent.type(await nameField(), ' Nord');
    await click('button', 'Enregistrer');
    expect(await screen.findByRole('heading', { level: 2, name: 'Logistique Nord' })).toBeInTheDocument();
    await click('link', 'Retour aux équipes');
    expect(await screen.findByRole('link', { name: 'Logistique Nord' })).toBeInTheDocument();
  });

  it('keeps unsaved edits when a background refresh fails, but not when the team is gone', async () => {
    renderApp('/equipes/team-a/modifier');
    await userEvent.type(await nameField(), ' Nord');

    const refresh = () =>
      act(async () => {
        await queryClient.invalidateQueries({ queryKey: ['teams'] });
        // TanStack Query notifies the components in a later task
        await new Promise(resolve => setTimeout(resolve, 20));
      });
    // A 500 is retried for a few seconds: fail it at once here
    queryClient.setDefaultOptions({ queries: { ...defaultOptions.queries, retry: false } });
    overrides['GET /teams/team-a'] = () => apiError(500, 'INTERNAL_ERROR', 'x');
    await refresh();
    expect(queryClient.getQueryState(['teams', 'team-a', 'detail'])?.status).toBe('error');
    expect(await nameField()).toHaveValue('Logistique Nord');

    overrides['GET /teams/team-a'] = () => apiError(404, 'NOT_FOUND', 'x');
    await refresh();
    expect(await screen.findByText('Cette équipe n’existe pas ou a été supprimée.')).toBeInTheDocument();
  });

  it('keeps unsaved edits when a background refresh is rate limited', async () => {
    renderApp('/equipes/team-a/modifier');
    await userEvent.type(await nameField(), ' Nord');
    overrides['GET /teams/team-a'] = () => apiError(429, 'RATE_LIMITED', 'x');
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: ['teams'] });
      await new Promise(resolve => setTimeout(resolve, 20));
    });
    expect(queryClient.getQueryState(['teams', 'team-a', 'detail'])?.status).toBe('error');
    expect(await nameField()).toHaveValue('Logistique Nord');
  });

  it('refreshes the untouched fields only, so an edit made elsewhere is not overwritten', async () => {
    renderApp('/equipes/team-a/modifier');
    await userEvent.type(await screen.findByRole('textbox', { name: 'Description' }), ' 2');
    teams[0] = { ...teams[0], name: 'Logistique Sud', description: 'Autre' };
    await act(() => queryClient.invalidateQueries({ queryKey: ['teams'] }));
    await waitFor(async () => expect(await nameField()).toHaveValue('Logistique Sud'));

    await click('button', 'Enregistrer');
    await waitFor(() => expect(calls('PUT', '/teams')).toHaveLength(1));
    expect(calls('PUT', '/teams')[0].body).toMatchObject({ name: 'Logistique Sud', description: 'Quai nord 2' });
  });

  it('does not open the created team when the user left before the answer', async () => {
    let respond!: (res: Response) => void;
    overrides['POST /teams'] = () => new Promise(resolve => (respond = resolve));
    const { router } = renderApp('/equipes/nouvelle');
    await userEvent.type(await nameField(), 'Accueil');
    await click('button', 'Créer l’équipe');
    await click('link', 'Annuler');

    respond(json(201, { id: 'team-new', name: 'Accueil', description: null, breakMinutes: null, manager: ME, members: [] }));
    expect(await screen.findByText('Équipe Accueil créée')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/equipes');
  });

  it('offers the managers beyond the first 100', async () => {
    const managers = Array.from({ length: 101 }, (_, i) => ({ ...person(`m${i}`, `Manager${i}`), role: 'manager' as const }));
    const original = fetchMock.getMockImplementation() as (url: string, init: RequestInit) => Promise<Response>;
    fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
      if (!url.includes('/users?')) return original(url, init);
      const page = Number(new URLSearchParams(url.split('?')[1]).get('page'));
      return json(200, { data: managers.slice((page - 1) * 100, page * 100), meta: { page, limit: 100, total: 101 } });
    });
    renderApp('/equipes/nouvelle');
    expect(await screen.findByRole('option', { name: 'Manager100 Durand' })).toBeInTheDocument();
  });

  it('sends another manager back to the read-only page, and refuses an employee', async () => {
    const other = renderApp('/equipes/team-b/modifier');
    await membersTable();
    expect(other.router.state.location.pathname).toBe('/equipes/team-b');
    other.unmount();
    queryClient.clear();

    role = 'employee';
    renderApp('/equipes/nouvelle');
    expect(await screen.findByText('Vous n’avez pas accès à cette page.')).toBeInTheDocument();
  });
});
