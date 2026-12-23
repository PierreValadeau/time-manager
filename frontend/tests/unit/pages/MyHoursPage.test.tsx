import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import AuthProvider from '../../../src/auth/AuthProvider';
import { CLOCKING_ROLES, type Role, type User } from '../../../src/auth/auth-context';
import { RequireAuth, RequireRole } from '../../../src/auth/guards';
import Layout from '../../../src/components/Layout';
import type { RouteHandle } from '../../../src/lib/page-title';
import { MY_CLOCKS_KEY } from '../../../src/lib/clocks';
import { queryClient } from '../../../src/lib/queryClient';
import type { DayOff, HoursSummary, PeriodSummary } from '../../../src/lib/summary';
import MyHoursPage from '../../../src/pages/MyHoursPage';
import { expectNoA11yViolations } from '../components/ui/axe';

const user = (role: Role): User => ({ id: 'u1', firstName: 'Léa', lastName: 'Martin', email: 'lea@trinity.market', role });

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const apiError = (status: number, code: string) => json(status, { error: { code, message: code } });

// Local time on a given day, as the API sends it
const at = (day: string, hours: number, minutes: number) => {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(year, month - 1, date, hours, minutes).toISOString();
};

const period = (day: string, overrides: Partial<PeriodSummary> = {}): PeriodSummary => ({
  period: day,
  workedMinutes: 374,
  autoBreakMinutes: 0,
  breakSkipped: false,
  firstClockIn: at(day, 8, 47),
  lastClockOut: at(day, 16, 0),
  sessions: 2,
  status: 'closed',
  ...overrides,
});

// Wednesday 18 November 2026, 15:00: this week runs from the 16th to the 22nd
const NOW = new Date(2026, 10, 18, 15, 0);

let role: Role;
let periods: PeriodSummary[];
let anomalies: number;
let daysOff: DayOff[];
let summaryResponse: (from: string, to: string) => Response | Promise<Response>;
let fetchMock: ReturnType<typeof vi.fn>;

const summaryCalls = () =>
  fetchMock.mock.calls.map(([url]) => String(url)).filter((url) => url.includes('/users/me/clocks/summary'));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  // jsdom has no layout: the Table only needs the observer to exist
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  role = 'employee';
  anomalies = 0;
  daysOff = [];
  periods = [
    period('2026-11-16'),
    period('2026-11-17', { workedMinutes: 465, sessions: 1, firstClockIn: at('2026-11-17', 8, 30), lastClockOut: at('2026-11-17', 16, 15) }),
    period('2026-11-18', { workedMinutes: 312, sessions: 2, lastClockOut: at('2026-11-18', 12, 30), status: 'open' }),
  ];
  summaryResponse = (from, to) => {
    const inRange = periods.filter((p) => p.period >= from && p.period <= to);
    const summary: HoursSummary = {
      from,
      to,
      totalMinutes: inRange.reduce((sum, p) => sum + p.workedMinutes, 0),
      daysOff: daysOff.filter(({ day }) => day >= from && day <= to),
      periods: inRange,
    };
    return json(200, summary);
  };
  fetchMock = vi.fn(async (url: string) => {
    if (url.endsWith('/auth/me')) return json(200, user(role));
    if (url.includes('/users/me/clocks/summary?')) {
      const params = new URL(url, 'http://localhost').searchParams;
      return summaryResponse(params.get('from')!, params.get('to')!);
    }
    if (url.includes('/users/me/clocks?status=anomaly')) {
      return json(200, { data: [], meta: { page: 1, limit: 1, total: anomalies } });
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

function renderPage(path = '/mes-heures') {
  const router = createMemoryRouter(
    [
      {
        element: <RequireAuth />,
        children: [
          {
            element: <Layout />,
            children: [
              {
                element: <RequireRole roles={CLOCKING_ROLES} />,
                children: [
                  { path: 'mes-heures', element: <MyHoursPage />, handle: { title: 'Mes heures' } satisfies RouteHandle },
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
        <RouterProvider router={router} />
      </AuthProvider>
    </QueryClientProvider>,
  );
  return router;
}

const table = () => screen.findByRole('table', { name: /Détail par jour/ });
const cells = (row: HTMLElement) => within(row).getAllByRole('cell').map((cell) => cell.textContent);

describe('MyHoursPage', () => {
  it('shows the page title and loads the week with a single summary call', async () => {
    renderPage();

    expect(await screen.findByRole('heading', { level: 1, name: 'Mes heures' })).toBeInTheDocument();
    expect(screen.getByText('Chargement de votre progression…')).toBeInTheDocument();
    await table();
    expect(summaryCalls()).toEqual(['/api/v1/users/me/clocks/summary?from=2026-11-16&to=2026-11-22&groupBy=day']);
  });

  it('shows today and this week against their goals', async () => {
    renderPage();

    const today = await screen.findByRole('progressbar', { name: 'Aujourd’hui' });
    expect(today).toHaveAttribute('aria-valuetext', '5h12 sur 7h00');
    // 374 + 465 + 312 minutes
    expect(screen.getByRole('progressbar', { name: 'Cette semaine' })).toHaveAttribute('aria-valuetext', '19h11 sur 35h00');
  });

  it('draws the chart with its text alternative and the table of days', async () => {
    renderPage();

    const figure = await screen.findByRole('figure', { name: 'Heures par jour, cette semaine' });
    expect(within(figure).getAllByTestId('bar')).toHaveLength(7);
    expect(figure.querySelector('figcaption')).toHaveTextContent(
      'Total 19h11 sur 3 jours travaillés, objectif 7h00 par jour, 1 jour au-dessus.',
    );

    // Days to come are left out of the table
    const rows = within(await table()).getAllByRole('row').slice(1);
    expect(rows.map(cells)).toEqual([
      ['lun. 16 nov.', '08:47', '16:00', '0h59', '6h14', '-'],
      ['mar. 17 nov.', '08:30', '16:15', '-', '7h45', '-'],
      ['mer. 18 nov.', '08:47', 'En cours', '-', '5h12', 'En cours'],
    ]);
    // The layout renders both navigations in jsdom (no CSS hides one): audit the page content
    await expectNoA11yViolations(screen.getByRole('main'));
  });

  it('lowers the goals for leave and public holidays', async () => {
    daysOff = [
      { day: '2026-11-18', reason: 'leave' },
      { day: '2026-11-19', reason: 'holiday' },
    ];
    renderPage();
    expect(await screen.findByRole('progressbar', { name: 'Cette semaine' })).toHaveAttribute('aria-valuetext', '19h11 sur 21h00');
    expect(screen.getByText('Congé : pas d’objectif')).toBeInTheDocument();
    expect(screen.queryByRole('progressbar', { name: 'Aujourd’hui' })).not.toBeInTheDocument();
  });

  it('expects nothing from a whole week off, named in the table', async () => {
    daysOff = ['16', '17', '18', '19', '20'].map((d) => ({ day: `2026-11-${d}`, reason: 'leave' }));
    periods = [period('2026-11-16')];
    renderPage();
    expect(await screen.findByText('Semaine non travaillée : pas d’objectif')).toBeInTheDocument();
    const rows = within(await table()).getAllByRole('row').slice(1);
    expect(cells(rows[1])).toEqual(['mar. 17 nov.', '-', '-', '-', '-', 'Congé']);
    await expectNoA11yViolations(screen.getByRole('main'));
  });

  it('still shows the days off of a period without any clock', async () => {
    daysOff = [{ day: '2026-11-17', reason: 'holiday' }];
    periods = [];
    renderPage();
    expect(await screen.findByText('Aucun pointage sur cette période.')).toBeInTheDocument();
    expect(within(await table()).getByText('Jour férié')).toBeInTheDocument();
    expect(screen.getByText('Objectif 7h00 par jour, hors congés et jours fériés')).toBeInTheDocument();
  });

  it('shows a day declared without break', async () => {
    periods = [period('2026-11-17', { sessions: 1, workedMinutes: 450, breakSkipped: true })];
    renderPage();
    const rows = within(await table()).getAllByRole('row').slice(1);
    expect(cells(rows[1])[3]).toBe('Sans pause');
  });

  it('says when the break was taken off automatically', async () => {
    periods = [period('2026-11-17', { sessions: 1, workedMinutes: 420, autoBreakMinutes: 60 })];
    renderPage();
    const rows = within(await table()).getAllByRole('row').slice(1);
    expect(cells(rows[1])[3]).toBe('1h00 (auto)');
    expect(screen.getByText(/la pause de votre équipe est déduite,\s+sauf si/)).toBeInTheDocument();
  });

  it('loads the chosen period, keeps it in the URL and goes back with the history', async () => {
    const router = renderPage();
    await table();

    const group = screen.getByRole('group', { name: 'Période' });
    expect(within(group).getByRole('radio', { name: 'Cette semaine' })).toBeChecked();
    await userEvent.click(within(group).getByRole('radio', { name: 'Semaine dernière' }));

    await waitFor(() => expect(summaryCalls()).toContain('/api/v1/users/me/clocks/summary?from=2026-11-09&to=2026-11-15&groupBy=day'));
    expect(router.state.location.search).toBe('?periode=last-week');
    expect(await screen.findByText('Aucun pointage sur cette période.')).toBeInTheDocument();

    await userEvent.click(within(group).getByRole('radio', { name: 'Ce mois-ci' }));
    await waitFor(() => expect(summaryCalls()).toContain('/api/v1/users/me/clocks/summary?from=2026-11-01&to=2026-11-30&groupBy=day'));
    const figure = await screen.findByRole('figure', { name: 'Heures par jour, ce mois-ci' });
    expect(within(figure).getAllByTestId('bar')).toHaveLength(30);

    await router.navigate(-1);
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Semaine dernière' })).toBeChecked());
  });

  it('announces the hours of the chosen period', async () => {
    periods.push(period('2026-11-10'));
    renderPage();
    expect(await screen.findByText('Heures affichées : cette semaine')).toHaveAttribute('role', 'status');

    await userEvent.click(screen.getByRole('radio', { name: 'Semaine dernière' }));
    expect(await screen.findByText('Heures affichées : semaine dernière')).toHaveAttribute('role', 'status');
  });

  it('reads the period from the URL', async () => {
    renderPage('/mes-heures?periode=last-30-days');
    expect(await screen.findByRole('radio', { name: '30 derniers jours' })).toBeChecked();
    await waitFor(() => expect(summaryCalls()).toContain('/api/v1/users/me/clocks/summary?from=2026-10-20&to=2026-11-18&groupBy=day'));
  });

  it('falls back to this week on an unknown period', async () => {
    renderPage('/mes-heures?periode=forever');
    expect(await screen.findByRole('radio', { name: 'Cette semaine' })).toBeChecked();
  });

  it('keeps the previous period on screen, flagged busy, while the next one loads', async () => {
    renderPage();
    await table();
    let resolve!: (response: Response) => void;
    summaryResponse = () => new Promise((r) => (resolve = r));

    await userEvent.click(screen.getByRole('radio', { name: 'Semaine dernière' }));

    // Still named after the week it shows, not the one being loaded
    const figure = screen.getByRole('figure', { name: 'Heures par jour, cette semaine' });
    await waitFor(() => expect(figure.closest('[aria-busy]')).toHaveAttribute('aria-busy', 'true'));
    resolve(json(200, { from: '2026-11-09', to: '2026-11-15', totalMinutes: 0, daysOff: [], periods: [] }));
    expect(await screen.findByText('Aucun pointage sur cette période.')).toBeInTheDocument();
    expect(screen.queryByRole('figure')).not.toBeInTheDocument();
  });

  it("does not show last week's progress after midnight on Monday", async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(new Date(2026, 10, 22, 23, 59, 30));
    renderPage();
    const week = await screen.findByRole('progressbar', { name: 'Cette semaine' });
    expect(week).toHaveAttribute('aria-valuetext', '19h11 sur 35h00');

    summaryResponse = () => new Promise(() => {});
    await act(() => vi.advanceTimersByTimeAsync(60_000));

    expect(await screen.findByText('Chargement de votre progression…')).toBeInTheDocument();
    expect(screen.queryByRole('progressbar', { name: 'Cette semaine' })).not.toBeInTheDocument();
  });

  it('says when nothing was clocked', async () => {
    periods = [];
    renderPage();

    expect(await screen.findByText('Aucun pointage sur cette période.')).toBeInTheDocument();
    expect(await screen.findByRole('progressbar', { name: 'Aujourd’hui' })).toHaveAttribute('aria-valuetext', '0h00 sur 7h00');
    expect(screen.queryByRole('figure')).not.toBeInTheDocument();
  });

  it('explains a loading error and retries', async () => {
    summaryResponse = () => apiError(403, 'FORBIDDEN');
    renderPage();

    expect(await screen.findByText('Impossible de charger votre progression.')).toBeInTheDocument();
    expect(screen.getByText('Impossible de charger vos heures sur cette période.')).toBeInTheDocument();

    summaryResponse = () => json(200, { from: '', to: '', totalMinutes: 0, daysOff: [], periods: [] });
    await userEvent.click(screen.getAllByRole('button', { name: 'Réessayer' })[0]);
    expect(await screen.findByText('Aucun pointage sur cette période.')).toBeInTheDocument();
  });

  it('warns about the sessions left out because of a forgotten clock-out', async () => {
    anomalies = 2;
    renderPage();

    expect(
      await screen.findByText(
        '2 sessions sans départ pointé sur les 90 derniers jours, non comptées. Votre manager doit les corriger.',
      ),
    ).toBeInTheDocument();
  });

  it('counts the anomalies of the last 90 days only, whatever the period shown', async () => {
    renderPage('/mes-heures?periode=last-week');
    await screen.findByText('Aucun pointage sur cette période.');

    // 90 days up to Wednesday 18 November, across the switch to winter time
    const urls = fetchMock.mock.calls.map(([url]) => String(url)).filter((url) => url.includes('status=anomaly'));
    expect(urls).toEqual(['/api/v1/users/me/clocks?status=anomaly&from=2026-08-21&to=2026-11-18&limit=1']);
  });

  it('recounts the anomalies when the open day leaves the summary', async () => {
    renderPage();
    await table();
    const anomalyCalls = () => fetchMock.mock.calls.filter(([url]) => String(url).includes('status=anomaly')).length;
    await waitFor(() => expect(anomalyCalls()).toBe(1));

    // Past the threshold, the open session turns into an anomaly on the next refresh
    anomalies = 1;
    periods = periods.filter((p) => p.status !== 'open');
    await queryClient.invalidateQueries({ queryKey: [...MY_CLOCKS_KEY, 'summary'] });

    expect(await screen.findByText(/^1 session sans départ pointé/)).toBeInTheDocument();
    expect(anomalyCalls()).toBe(2);
  });

  it('shows no warning without anomalies', async () => {
    renderPage();
    await table();

    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url).includes('status=anomaly'))).toBe(true));
    expect(screen.queryByText(/sans départ pointé/)).not.toBeInTheDocument();
  });

  it('is not open to the admin', async () => {
    role = 'admin';
    renderPage();

    expect(await screen.findByText('Vous n’avez pas accès à cette page.')).toBeInTheDocument();
    expect(summaryCalls()).toHaveLength(0);
  });
});
