import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import AuthProvider from '../../../src/auth/AuthProvider';
import { MANAGER_ROLES, type Role, type User } from '../../../src/auth/auth-context';
import { RequireAuth, RequireRole } from '../../../src/auth/guards';
import Layout from '../../../src/components/Layout';
import { ToastProvider } from '../../../src/components/ui';
import type { RouteHandle } from '../../../src/lib/page-title';
import { queryClient } from '../../../src/lib/queryClient';
import { TEAMS_KEY, type TeamListItem, type TeamReport, type TeamSession, type TeamSummary } from '../../../src/lib/team';
import TeamDashboardPage from '../../../src/pages/TeamDashboardPage';
import { expectNoA11yViolations } from '../components/ui/axe';

const ME = 'manager-1';
const user = (role: Role): User => ({ id: ME, firstName: 'Nadia', lastName: 'Benali', email: 'nadia@trinity.market', role });

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const apiError = (status: number, code: string, message = code) => json(status, { error: { code, message } });

const person = (id: string, firstName: string, lastName: string) => ({ id, firstName, lastName });

const team = (id: string, name: string, managerId = ME): TeamListItem => ({
  id,
  name,
  description: null,
  manager: person(managerId, 'X', 'Y'),
  memberCount: 2,
});

// Wednesday 18 November 2026, 15:00 (Europe/Paris, see tests/setup.ts)
const NOW = new Date(2026, 10, 18, 15, 0);

const anomaly = (id: string, firstName: string, clockIn: Date, clockOut: Date | null): TeamSession => ({
  id,
  userId: `user-${firstName}`,
  clockIn: clockIn.toISOString(),
  clockOut: clockOut?.toISOString() ?? null,
  workedMinutes: null,
  breakMinutes: 0,
  breakSkipped: false,
  status: 'anomaly',
  user: person(`user-${firstName}`, firstName, 'Durand'),
});

let role: Role;
let teams: TeamListItem[];
let anomalies: TeamSession[];
let summary: TeamSummary;
let report: TeamReport;
let putResponse: () => Response | Promise<Response>;
// Over the number of sessions returned when the API has more pages
let anomalyTotal: number | undefined;
let fetchMock: ReturnType<typeof vi.fn>;

const calls = (part: string) =>
  fetchMock.mock.calls.map(([url]) => String(url)).filter((url) => url.includes(part));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  role = 'manager';
  teams = [team('team-a', 'Support N1'), team('team-b', 'Ventes', 'other-manager'), team('team-c', 'Logistique')];
  anomalies = [
    anomaly('s2', 'Bruno', new Date(2026, 10, 16, 9, 0), null),
    anomaly('s1', 'Camille', new Date(2026, 10, 10, 8, 30), new Date(2026, 10, 11, 4, 0)),
  ];
  summary = {
    teamId: 'team-a',
    from: '2026-10-20',
    to: '2026-11-18',
    averageDailyMinutes: 438,
    averageWeeklyMinutes: null,
    members: [
      { userId: 'user-Bruno', firstName: 'Bruno', lastName: 'Durand', averageDailyMinutes: 431, averageWeeklyMinutes: 2110, daysWithoutBreak: 2 },
      { userId: 'user-Camille', firstName: 'Camille', lastName: 'Durand', averageDailyMinutes: null, averageWeeklyMinutes: null, daysWithoutBreak: 0 },
    ],
  };
  report = {
    from: '2026-10-20',
    to: '2026-11-18',
    scope: { teamId: 'team-a', employees: 2 },
    kpis: { punctualityRate: { value: 91.4, unit: 'percent' }, overtimeMinutes: { value: 75, unit: 'minutes' } },
  };
  anomalyTotal = undefined;
  putResponse = () => json(200, { ...anomalies[0], status: 'closed' });
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/auth/me')) return json(200, user(role));
    if (url.startsWith('/api/v1/teams?')) {
      const page = Number(new URLSearchParams(url.split('?')[1]).get('page') ?? 1);
      return json(200, { data: teams.slice((page - 1) * 100, page * 100), meta: { page, limit: 100, total: teams.length } });
    }
    if (url.includes('/summary?')) return json(200, summary);
    if (url.startsWith('/api/v1/reports?')) return json(200, report);
    if (url.includes('/clocks?status=anomaly')) {
      return json(200, { data: anomalies, meta: { page: 1, limit: 100, total: anomalyTotal ?? anomalies.length } });
    }
    if (init?.method === 'PUT' && url.startsWith('/api/v1/clocks/')) {
      const res = await putResponse();
      // A corrected session leaves the anomalies
      if (res.ok) anomalies = anomalies.filter((s) => !url.endsWith(s.id));
      return res;
    }
    return apiError(404, 'NOT_FOUND');
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  queryClient.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function renderPage(path = '/equipe') {
  const router = createMemoryRouter(
    [
      {
        element: <RequireAuth />,
        children: [
          {
            element: <Layout />,
            children: [
              { path: 'autre', element: <p>Autre page</p>, handle: { title: 'Autre' } satisfies RouteHandle },
              {
                element: <RequireRole roles={MANAGER_ROLES} />,
                children: [
                  { path: 'equipe', element: <TeamDashboardPage />, handle: { title: 'Mon équipe' } satisfies RouteHandle },
                ],
              },
            ],
          },
        ],
      },
    ],
    { initialEntries: [path] },
  );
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

const membersTable = () => screen.findByRole('table', { name: 'Moyennes par membre' });
const cells = (row: HTMLElement) => within(row).getAllByRole('cell').map((cell) => cell.textContent);

// Opens the form of Bruno's forgotten session and fills it
async function fillCorrection(departure = '2026-11-16T17:30') {
  await userEvent.click(await screen.findByRole('button', { name: 'Corriger la session de Bruno Durand' }));
  const item = document.getElementById('session-s2')!;
  await userEvent.type(within(item).getByLabelText(/Départ/), departure);
  await userEvent.type(within(item).getByLabelText(/Motif/), 'Oubli');
  return item;
}
const submit = (item: HTMLElement) =>
  userEvent.click(within(item).getByRole('button', { name: 'Enregistrer la correction' }));
const putBody = () => JSON.parse(fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT')![1].body);

// Overrides the routes containing a given part, the others keep their mock
function overrideRoutes(parts: string[], respond: () => Response | Promise<Response>) {
  const original = fetchMock.getMockImplementation() as (url: string, init?: RequestInit) => Promise<Response>;
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
    parts.some((part) => url.includes(part)) ? respond() : original(url, init),
  );
}

const kpi = (label: string) => screen.getByText(label, { selector: 'dt' }).parentElement!;

describe('TeamDashboardPage', () => {
  it('offers only the teams the manager manages and loads the first one in one call per route', async () => {
    renderPage();

    expect(await screen.findByRole('heading', { level: 1, name: 'Mon équipe' })).toBeInTheDocument();
    const select = await screen.findByRole('combobox', { name: 'Équipe' });
    expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual(['Support N1', 'Logistique']);

    await membersTable();
    // Last 30 days up to today; anomalies over the last 90 days
    expect(calls('/summary?')).toEqual(['/api/v1/teams/team-a/summary?from=2026-10-20&to=2026-11-18']);
    expect(calls('/reports?')).toEqual(['/api/v1/reports?from=2026-10-20&to=2026-11-18&teamId=team-a']);
    expect(calls('/clocks?')).toEqual(['/api/v1/teams/team-a/clocks?status=anomaly&from=2026-08-21&to=2026-11-18&limit=100']);
  });

  it('shows the KPIs, the averages, and "-" with its reason when there is nothing to measure', async () => {
    renderPage();
    const rows = within(await membersTable()).getAllByRole('row').slice(1);

    expect(kpi('Ponctualité')).toHaveTextContent('91,4 %');
    expect(kpi('Heures supplémentaires')).toHaveTextContent('1h15');
    expect(kpi('Moyenne par jour')).toHaveTextContent('7h18');
    expect(kpi('Moyenne par semaine')).toHaveTextContent('-Aucune semaine complète, terminée, sans session à corriger, congé ni jour férié sur la période.');
    expect(rows.map(cells)).toEqual([
      ['Bruno Durand', '7h11', '35h10', '2'],
      ['Camille Durand', '-', '-', '0'],
    ]);
    await expectNoA11yViolations(screen.getByRole('main'));
  });

  it('shows a zero as a value, not as "-"', async () => {
    report.kpis.overtimeMinutes.value = 0;
    renderPage();
    await membersTable();
    expect(kpi('Heures supplémentaires')).toHaveTextContent(/^Heures supplémentaires0h00$/);
  });

  it('lets the admin pick any team', async () => {
    role = 'admin';
    renderPage();
    const select = await screen.findByRole('combobox', { name: 'Équipe' });
    expect(within(select).getAllByRole('option')).toHaveLength(3);
  });

  it('tells a manager without team that there is nothing to show', async () => {
    teams = [team('team-b', 'Ventes', 'other-manager')];
    renderPage();
    expect(await screen.findByText('Vous ne gérez aucune équipe pour l’instant.')).toBeInTheDocument();
    expect(calls('/summary?')).toEqual([]);
  });

  it('keeps the team and the period in the URL', async () => {
    const router = renderPage('/equipe?periode=last-week');
    expect(await screen.findByRole('radio', { name: 'Semaine dernière' })).toBeChecked();
    await waitFor(() => expect(calls('/summary?')).toEqual(['/api/v1/teams/team-a/summary?from=2026-11-09&to=2026-11-15']));

    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Équipe' }), 'Logistique');

    expect(router.state.location.search).toBe('?periode=last-week&equipe=team-c');
    await waitFor(() => expect(calls('/reports?')).toContain('/api/v1/reports?from=2026-11-09&to=2026-11-15&teamId=team-c'));
  });

  it('shows the sessions to correct on arrival, each with a link that opens its form', async () => {
    renderPage();

    // Punctuality does count them
    expect(await screen.findByText(/2 sessions à corriger sur les 90 derniers jours/)).toHaveTextContent(
      'elles ne comptent ni dans les moyennes ni dans les heures supplémentaires.',
    );
    const link = screen.getByRole('link', { name: 'Bruno Durand, lun. 16 nov., 09:00 - sans départ' });
    expect(link).toHaveAttribute('href', '#session-s2');
    expect(
      screen.getByRole('link', { name: 'Camille Durand, mar. 10 nov., 08:30 - mer. 11 nov., 04:00' }),
    ).toHaveAttribute('href', '#session-s1');

    await userEvent.click(link);

    const item = document.getElementById('session-s2')!;
    expect(within(item).getByRole('button', { name: 'Corriger la session de Bruno Durand' })).toHaveAttribute('aria-expanded', 'true');
    expect(within(item).getByLabelText(/Arrivée/)).toHaveValue('2026-11-16T09:00');
    expect(within(item).getByLabelText(/Départ/)).toHaveValue('');
  });

  it('corrects a session, then refreshes the list and the indicators', async () => {
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Corriger la session de Bruno Durand' }));
    const item = document.getElementById('session-s2')!;
    await userEvent.type(within(item).getByLabelText(/Départ/), '2026-11-16T17:30');
    await userEvent.type(within(item).getByLabelText(/Motif/), 'Oubli de pointage');
    const summaryCallsBefore = calls('/summary?').length;

    await userEvent.click(within(item).getByRole('button', { name: 'Enregistrer la correction' }));

    const put = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT')!;
    expect(put[0]).toBe('/api/v1/clocks/s2');
    expect(JSON.parse(put[1].body)).toEqual({
      clockIn: new Date(2026, 10, 16, 9, 0).toISOString(),
      clockOut: new Date(2026, 10, 16, 17, 30).toISOString(),
      reason: 'Oubli de pointage',
    });
    expect(await screen.findByText('Session de Bruno Durand corrigée')).toBeInTheDocument();
    await waitFor(() => expect(document.getElementById('session-s2')).toBeNull());
    expect(screen.getByText(/^1 session à corriger/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Sessions à corriger' })).toHaveFocus();
    expect(calls('/summary?').length).toBeGreaterThan(summaryCallsBefore);
  });

  it('focuses the first invalid field, each one with its own error', async () => {
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Corriger la session de Bruno Durand' }));
    const item = document.getElementById('session-s2')!;
    const save = within(item).getByRole('button', { name: 'Enregistrer la correction' });

    await userEvent.click(save);
    expect(within(item).getByLabelText(/Départ/)).toHaveFocus();
    expect(within(item).getByLabelText(/Départ/)).toHaveAccessibleDescription('Renseignez le départ.');
    expect(within(item).getByLabelText(/Arrivée/)).not.toHaveAttribute('aria-invalid');

    await userEvent.clear(within(item).getByLabelText(/Arrivée/));
    await userEvent.type(within(item).getByLabelText(/Départ/), '2026-11-16T17:30');
    await userEvent.click(save);
    expect(within(item).getByLabelText(/Arrivée/)).toHaveFocus();
    expect(within(item).getByLabelText(/Arrivée/)).toHaveAccessibleDescription('Renseignez l’arrivée.');
    expect(within(item).getByLabelText(/Départ/)).not.toHaveAttribute('aria-invalid');

    await userEvent.type(within(item).getByLabelText(/Arrivée/), '2026-11-16T09:00');
    await userEvent.click(save);
    expect(within(item).getByLabelText(/Motif/)).toHaveFocus();
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false);
    await expectNoA11yViolations(screen.getByRole('main'));
  });

  it('announces the indicators of the chosen period', async () => {
    renderPage();
    expect(await screen.findByText('Indicateurs affichés : 30 derniers jours')).toHaveAttribute('role', 'status');

    await userEvent.click(screen.getByRole('radio', { name: 'Semaine dernière' }));
    expect(await screen.findByText('Indicateurs affichés : semaine dernière')).toHaveAttribute('role', 'status');
  });

  it('checks the times and the reason before sending', async () => {
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Corriger la session de Bruno Durand' }));
    const item = document.getElementById('session-s2')!;
    await userEvent.type(within(item).getByLabelText(/Départ/), '2026-11-16T08:00');

    await userEvent.click(within(item).getByRole('button', { name: 'Enregistrer la correction' }));

    expect(within(item).getByLabelText(/Départ/)).toHaveAccessibleDescription('Le départ doit être après l’arrivée.');
    expect(within(item).getByLabelText(/Motif/)).toHaveAccessibleDescription(
      'Enregistré avec la session. Indiquez le motif de la correction.',
    );
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false);
  });

  it('refuses a departure in the future', async () => {
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Corriger la session de Bruno Durand' }));
    const item = document.getElementById('session-s2')!;
    await userEvent.type(within(item).getByLabelText(/Départ/), '2026-11-18T18:00');
    await userEvent.type(within(item).getByLabelText(/Motif/), 'Oubli');

    await userEvent.click(within(item).getByRole('button', { name: 'Enregistrer la correction' }));

    expect(within(item).getByLabelText(/Départ/)).toHaveAccessibleDescription('Le départ ne peut pas être dans le futur.');
  });

  it('sends the break answer only when the team has a break', async () => {
    anomalies = [{ ...anomalies[0], breakMinutes: 60 }, anomalies[1]];
    renderPage();
    const item = await fillCorrection();
    const box = within(item).getByRole('checkbox', { name: /sans pause : ne pas déduire la pause de 1h00/ });
    expect(box).not.toBeChecked();
    await userEvent.click(box);
    await submit(item);
    await waitFor(() => expect(putBody()).toMatchObject({ breakTaken: false }));

    putResponse = () => apiError(500, 'INTERNAL_ERROR');
    await userEvent.click(await screen.findByRole('button', { name: 'Corriger la session de Camille Durand' }));
    expect(within(document.getElementById('session-s1')!).queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it('shows the API message when the correction overlaps another session', async () => {
    putResponse = () => apiError(409, 'CONFLICT', 'La session chevauche une autre session de ce salarié');
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Corriger la session de Bruno Durand' }));
    const item = document.getElementById('session-s2')!;
    await userEvent.type(within(item).getByLabelText(/Départ/), '2026-11-16T17:30');
    await userEvent.type(within(item).getByLabelText(/Motif/), 'Oubli');

    await userEvent.click(within(item).getByRole('button', { name: 'Enregistrer la correction' }));

    expect(await within(item).findByRole('alert')).toHaveTextContent('La session chevauche une autre session de ce salarié');
    expect(document.getElementById('session-s2')).not.toBeNull();
  });

  it('says when nothing is left to correct', async () => {
    anomalies = [];
    renderPage();
    expect(await screen.findByText('Aucune session à corriger sur les 90 derniers jours.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Durand/ })).toBeNull();
  });

  it('confirms the correction even when the indicators answer after the list', async () => {
    renderPage();
    const item = await fillCorrection();
    await membersTable();
    overrideRoutes(['/summary?', '/reports?'], () => new Promise<Response>(() => {}));

    await submit(item);

    await waitFor(() => expect(document.getElementById('session-s2')).toBeNull());
    expect(screen.getByText('Session de Bruno Durand corrigée')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Sessions à corriger' })).toHaveFocus();
  });

  it('counts every session beyond the page and folds the long list of links', async () => {
    anomalies = Array.from({ length: 100 }, (_, i) => anomaly(`s${i}`, `Nom${i}`, new Date(2026, 10, 16, 9, 0), null));
    anomalyTotal = 110;
    renderPage();

    expect(await screen.findByText(/^110 sessions à corriger/)).toBeInTheDocument();
    expect(screen.getByText(/^Les 100 sessions les plus récentes sur 110 sont affichées/)).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /Durand/ })).toHaveLength(5);

    await userEvent.click(screen.getByRole('button', { name: 'Afficher 95 autres sessions' }));

    expect(screen.getAllByRole('link', { name: /Durand/ })).toHaveLength(100);
    expect(screen.getByRole('button', { name: 'Afficher moins de sessions' })).toHaveAttribute('aria-expanded', 'true');
  });

  it('keeps the form and the indicators when a background refresh fails', async () => {
    renderPage();
    const item = await fillCorrection();
    await membersTable();
    overrideRoutes(['/clocks?', '/summary?', '/reports?', '/teams?'], () => apiError(403, 'FORBIDDEN'));

    await queryClient.invalidateQueries({ queryKey: TEAMS_KEY });

    expect(await screen.findByText(/^Impossible de charger les sessions à corriger\. Les données affichées/)).toBeInTheDocument();
    expect(screen.getByText(/^Impossible de charger les indicateurs de l’équipe\. Les données affichées/)).toBeInTheDocument();
    expect(screen.getByText(/^Impossible de charger vos équipes\. Les données affichées/)).toBeInTheDocument();
    expect(within(item).getByLabelText(/Motif/)).toHaveValue('Oubli');
    expect(item).toBeInTheDocument();
    expect(kpi('Ponctualité')).toHaveTextContent('91,4 %');
  });

  it('shows only an error, with a retry, when the first load fails', async () => {
    overrideRoutes(['/clocks?'], () => apiError(403, 'FORBIDDEN'));
    renderPage();
    expect(await screen.findByText('Impossible de charger les sessions à corriger.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Réessayer' })).toBeInTheDocument();
    expect(screen.queryByText('Chargement des sessions…')).toBeNull();
  });

  it('sends an untouched arrival to the second', async () => {
    anomalies = [anomaly('s2', 'Bruno', new Date(2026, 10, 16, 9, 0, 42), null)];
    renderPage();
    await submit(await fillCorrection());
    expect(putBody().clockIn).toBe(new Date(2026, 10, 16, 9, 0, 42).toISOString());
  });

  it('still reports a refused correction when the session has left the list', async () => {
    let answer!: (res: Response) => void;
    putResponse = () => new Promise<Response>((resolve) => (answer = resolve));
    renderPage();
    await submit(await fillCorrection());
    anomalies = anomalies.filter((s) => s.id !== 's2');
    await queryClient.invalidateQueries({ queryKey: TEAMS_KEY });
    await waitFor(() => expect(document.getElementById('session-s2')).toBeNull());

    answer(apiError(409, 'CONFLICT', 'La session chevauche une autre session'));

    expect(await screen.findByText('Session de Bruno Durand : La session chevauche une autre session')).toBeInTheDocument();
  });

  it.each([
    ['400 on clockOut', () => json(400, { error: { code: 'VALIDATION_ERROR', message: 'x', details: [{ field: 'clockOut', issue: 'x' }] } }), 'Le départ doit être après l’arrivée et ne peut pas être dans le futur.'],
    ['429', () => apiError(429, 'RATE_LIMITED', 'Trop de requêtes, réessayez dans une minute'), 'Trop de requêtes, réessayez dans une minute'],
    ['403', () => apiError(403, 'FORBIDDEN', 'Accès refusé'), 'Accès refusé'],
  ])('explains a refused correction in the form (%s)', async (_, respond, message) => {
    putResponse = respond;
    renderPage();
    const item = await fillCorrection();
    await submit(item);
    expect(await within(item).findByText(message)).toBeInTheDocument();
    expect(within(item).getByLabelText(/Motif/)).toHaveValue('Oubli');
  });

  it('gives the focus back to "Corriger" after a cancel', async () => {
    renderPage();
    const item = await fillCorrection();
    await userEvent.click(within(item).getByRole('button', { name: 'Annuler' }));
    expect(within(item).queryByLabelText(/Motif/)).toBeNull();
    expect(within(item).getByRole('button', { name: /^Corriger/ })).toHaveFocus();
  });

  it('reports a refused correction even after a team change', async () => {
    let answer!: (res: Response) => void;
    putResponse = () => new Promise<Response>((resolve) => (answer = resolve));
    renderPage();
    await submit(await fillCorrection());
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Équipe' }), 'Logistique');
    anomalies = [];

    answer(apiError(409, 'CONFLICT', 'La session chevauche une autre session'));

    expect(await screen.findByText('Session de Bruno Durand : La session chevauche une autre session')).toBeInTheDocument();
    // Once read, it does not follow to the next team
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Équipe' }), 'Support N1');
    await waitFor(() => expect(screen.queryByText(/La session chevauche/)).toBeNull());
  });

  it('reports a refused correction in a toast once the user has left the page', async () => {
    let answer!: (res: Response) => void;
    putResponse = () => new Promise<Response>((resolve) => (answer = resolve));
    const router = renderPage();
    await submit(await fillCorrection());
    await act(() => router.navigate('/autre'));
    expect(screen.queryByRole('heading', { name: 'Sessions à corriger' })).toBeNull();

    answer(apiError(409, 'CONFLICT', 'La session chevauche une autre session'));

    expect(await screen.findByText('Session de Bruno Durand : La session chevauche une autre session')).toHaveClass('toast');
  });

  it('leaves the focus alone when the user has moved on before the answer', async () => {
    let answer!: (res: Response) => void;
    putResponse = () => new Promise<Response>((resolve) => (answer = resolve));
    renderPage();
    const item = await fillCorrection();
    await submit(item);
    await userEvent.click(within(item).getByRole('button', { name: 'Annuler' }));
    const select = screen.getByRole('combobox', { name: 'Équipe' });
    select.focus();

    answer(json(200, { ...anomalies[0], status: 'closed' }));

    expect(await screen.findByText('Session de Bruno Durand corrigée')).toBeInTheDocument();
    await waitFor(() => expect(document.getElementById('session-s2')).toBeNull());
    expect(select).toHaveFocus();
  });

  it('keeps the open form when the dates change at midnight', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(new Date(2026, 10, 18, 23, 59, 30));
    renderPage();
    const item = await fillCorrection();
    let answer!: (res: Response) => void;
    overrideRoutes(['/clocks?'], () => new Promise<Response>((resolve) => (answer = resolve)));

    act(() => void vi.advanceTimersByTime(60_000));

    await waitFor(() => expect(calls('/clocks?').at(-1)).toContain('to=2026-11-19'));
    expect(item).toBeInTheDocument();
    answer(json(200, { data: anomalies, meta: { page: 1, limit: 100, total: 2 } }));
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(within(item).getByLabelText(/Motif/)).toHaveValue('Oubli');
  });

  it('closes the form when the team changes', async () => {
    renderPage();
    await fillCorrection();
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Équipe' }), 'Logistique');
    expect(await screen.findByRole('button', { name: 'Corriger la session de Bruno Durand' })).toHaveAttribute('aria-expanded', 'false');
  });

  it('finds a managed team beyond the first 100 teams', async () => {
    teams = [
      ...Array.from({ length: 100 }, (_, i) => team(`other-${i}`, `Autre ${i}`, 'other-manager')),
      team('team-z', 'Zone Nord'),
    ];
    renderPage();
    const select = await screen.findByRole('combobox', { name: 'Équipe' });
    expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual(['Zone Nord']);
  });

  describe('new day', () => {
    let teamDetail: { breakMinutes: number | null; members: ReturnType<typeof person>[] };
    let postResponse: () => Response | Promise<Response>;

    beforeEach(() => {
      teamDetail = {
        breakMinutes: 60,
        members: [person('user-Bruno', 'Bruno', 'Durand'), person('user-Camille', 'Camille', 'Durand')],
      };
      postResponse = () => json(201, { ...anomalies[0], status: 'closed' });
      const original = fetchMock.getMockImplementation() as (url: string, init?: RequestInit) => Promise<Response>;
      fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
        if (url === '/api/v1/teams/team-a')
          return json(200, { id: 'team-a', name: 'Support N1', description: null, manager: person(ME, 'Nadia', 'Benali'), ...teamDetail });
        if (init?.method === 'POST' && /^\/api\/v1\/users\/[^/]+\/clocks$/.test(url)) return postResponse();
        return original(url, init);
      });
    });

    const section = () => screen.getByRole('region', { name: 'Journée non pointée' });
    const openForm = async () => {
      await userEvent.click(await screen.findByRole('button', { name: 'Ajouter une journée' }));
      return within(section()).findByRole('combobox', { name: /Membre/ });
    };
    const fillDay = async (member = 'Camille Durand') => {
      await userEvent.selectOptions(await openForm(), member);
      await userEvent.type(within(section()).getByLabelText(/Arrivée/), '2026-11-17T09:00');
      await userEvent.type(within(section()).getByLabelText(/Départ/), '2026-11-17T17:30');
      await userEvent.type(within(section()).getByLabelText(/Motif/), 'Badge oublié');
    };
    const postCall = () => fetchMock.mock.calls.find(([, init]) => init?.method === 'POST');

    it('loads the members only when the form opens', async () => {
      renderPage();
      const button = await screen.findByRole('button', { name: 'Ajouter une journée' });
      expect(button).toHaveAttribute('aria-expanded', 'false');
      const detailCalls = () => calls('/api/v1/teams/team-a').filter((url) => url === '/api/v1/teams/team-a');
      expect(detailCalls()).toEqual([]);

      await openForm();

      expect(button).toHaveAttribute('aria-expanded', 'true');
      expect(detailCalls()).toHaveLength(1);
      await expectNoA11yViolations(screen.getByRole('main'));
    });

    it('adds the day of the chosen member, then refreshes the indicators and gives the focus back', async () => {
      renderPage();
      await fillDay();
      await userEvent.click(within(section()).getByRole('checkbox', { name: /ne pas déduire la pause de 1h00/ }));
      const summaryCallsBefore = calls('/summary?').length;

      await userEvent.click(within(section()).getByRole('button', { name: 'Ajouter la journée' }));

      expect(await screen.findByText('Journée ajoutée pour Camille Durand')).toBeInTheDocument();
      const [url, init] = postCall()!;
      expect(url).toBe('/api/v1/users/user-Camille/clocks');
      expect(JSON.parse(init.body)).toEqual({
        clockIn: new Date(2026, 10, 17, 9, 0).toISOString(),
        clockOut: new Date(2026, 10, 17, 17, 30).toISOString(),
        reason: 'Badge oublié',
        breakTaken: false,
      });
      await waitFor(() => expect(within(section()).queryByLabelText(/Motif/)).toBeNull());
      expect(screen.getByRole('button', { name: 'Ajouter une journée' })).toHaveFocus();
      expect(calls('/summary?').length).toBeGreaterThan(summaryCallsBefore);
    });

    it('sends no break answer when the team has no break', async () => {
      teamDetail.breakMinutes = null;
      renderPage();
      await fillDay('Bruno Durand');
      expect(within(section()).queryByRole('checkbox')).not.toBeInTheDocument();

      await userEvent.click(within(section()).getByRole('button', { name: 'Ajouter la journée' }));

      await waitFor(() => expect(postCall()).toBeDefined());
      expect(postCall()![0]).toBe('/api/v1/users/user-Bruno/clocks');
      expect(JSON.parse(postCall()![1].body)).not.toHaveProperty('breakTaken');
    });

    it('starts without a member and asks for one first', async () => {
      renderPage();
      const select = await openForm();
      expect(select).toHaveValue('');

      await userEvent.type(within(section()).getByLabelText(/Arrivée/), '2026-11-17T09:00');
      await userEvent.type(within(section()).getByLabelText(/Départ/), '2026-11-17T17:30');
      await userEvent.type(within(section()).getByLabelText(/Motif/), 'Badge oublié');
      await userEvent.click(within(section()).getByRole('button', { name: 'Ajouter la journée' }));

      expect(select).toHaveFocus();
      expect(select).toHaveAccessibleDescription('Choisissez un membre.');
      expect(postCall()).toBeUndefined();

      await userEvent.selectOptions(select, 'Bruno Durand');
      await userEvent.click(within(section()).getByRole('button', { name: 'Ajouter la journée' }));
      await waitFor(() => expect(postCall()?.[0]).toBe('/api/v1/users/user-Bruno/clocks'));
    });

    it('checks the times and the reason before sending', async () => {
      renderPage();
      await userEvent.selectOptions(await openForm(), 'Camille Durand');

      await userEvent.click(within(section()).getByRole('button', { name: 'Ajouter la journée' }));

      expect(within(section()).getByLabelText(/Arrivée/)).toHaveFocus();
      expect(within(section()).getByLabelText(/Arrivée/)).toHaveAccessibleDescription('Renseignez l’arrivée.');
      expect(within(section()).getByLabelText(/Motif/)).toHaveAccessibleDescription(
        'Enregistré avec la session. Indiquez le motif de l’ajout.',
      );
      expect(postCall()).toBeUndefined();
    });

    it('keeps the form and shows the API message when the day overlaps a session', async () => {
      postResponse = () => apiError(409, 'CONFLICT', 'La session chevauche une autre session de ce salarié');
      renderPage();
      await fillDay();

      await userEvent.click(within(section()).getByRole('button', { name: 'Ajouter la journée' }));

      const form = within(section()).getByLabelText(/Motif/).closest('form')!;
      expect(await within(form).findByRole('alert')).toHaveTextContent('La session chevauche une autre session de ce salarié');
      expect(within(section()).getByLabelText(/Motif/)).toHaveValue('Badge oublié');
    });

    it('says when the team has no member', async () => {
      teamDetail.members = [];
      renderPage();
      await userEvent.click(await screen.findByRole('button', { name: 'Ajouter une journée' }));
      expect(await within(section()).findByText('Cette équipe n’a aucun membre.')).toBeInTheDocument();
    });

    it('gives the focus back to "Ajouter une journée" after a cancel', async () => {
      renderPage();
      await openForm();
      await userEvent.click(within(section()).getByRole('button', { name: 'Annuler' }));
      expect(within(section()).queryByRole('combobox')).toBeNull();
      expect(screen.getByRole('button', { name: 'Ajouter une journée' })).toHaveFocus();
    });
  });
});
