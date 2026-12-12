import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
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
import type { TeamListItem, TeamReport, TeamSession, TeamSummary } from '../../../src/lib/team';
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
  status: 'anomaly',
  user: person(`user-${firstName}`, firstName, 'Durand'),
});

let role: Role;
let teams: TeamListItem[];
let anomalies: TeamSession[];
let summary: TeamSummary;
let report: TeamReport;
let putResponse: () => Response;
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
      { userId: 'user-Bruno', firstName: 'Bruno', lastName: 'Durand', averageDailyMinutes: 431, averageWeeklyMinutes: 2110 },
      { userId: 'user-Camille', firstName: 'Camille', lastName: 'Durand', averageDailyMinutes: null, averageWeeklyMinutes: null },
    ],
  };
  report = {
    from: '2026-10-20',
    to: '2026-11-18',
    scope: { teamId: 'team-a', employees: 2 },
    kpis: { punctualityRate: { value: 91.4, unit: 'percent' }, overtimeMinutes: { value: 75, unit: 'minutes' } },
  };
  putResponse = () => json(200, { ...anomalies[0], status: 'closed' });
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/auth/me')) return json(200, user(role));
    if (url.startsWith('/api/v1/teams?')) return json(200, { data: teams, meta: { page: 1, limit: 100, total: teams.length } });
    if (url.includes('/summary?')) return json(200, summary);
    if (url.startsWith('/api/v1/reports?')) return json(200, report);
    if (url.includes('/clocks?status=anomaly')) {
      return json(200, { data: anomalies, meta: { page: 1, limit: 100, total: anomalies.length } });
    }
    if (init?.method === 'PUT' && url.startsWith('/api/v1/clocks/')) {
      const res = putResponse();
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
    expect(kpi('Moyenne par semaine')).toHaveTextContent('-Aucune semaine complète et terminée sur la période.');
    expect(rows.map(cells)).toEqual([
      ['Bruno Durand', '7h11', '35h10'],
      ['Camille Durand', '-', '-'],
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

    expect(await screen.findByText(/2 sessions à corriger sur les 90 derniers jours/)).toBeInTheDocument();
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
});
