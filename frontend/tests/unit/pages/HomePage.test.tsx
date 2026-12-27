import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import AuthProvider from '../../../src/auth/AuthProvider';
import { RequireAuth } from '../../../src/auth/guards';
import type { Role, User } from '../../../src/auth/auth-context';
import { ToastProvider } from '../../../src/components/ui';
import type { Session } from '../../../src/lib/clocks';
import { queryClient } from '../../../src/lib/queryClient';
import HomePage from '../../../src/pages/HomePage';
import { expectNoA11yViolations } from '../components/ui/axe';

const user = (role: Role): User => ({ id: 'u1', firstName: 'Léa', lastName: 'Martin', email: 'lea@trinity.market', role });

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const apiError = (status: number, code: string) => json(status, { error: { code, message: code } });

// Today at the given local time, as the API sends it
const at = (hours: number, minutes: number) => {
  const date = new Date();
  date.setHours(hours, minutes, 0, 0);
  return date.toISOString();
};

const session = (overrides: Partial<Session>): Session => ({
  id: 's1',
  userId: 'u1',
  clockIn: at(8, 47),
  clockOut: null,
  workedMinutes: null,
  breakMinutes: 0,
  breakSkipped: false,
  status: 'open',
  ...overrides,
});

let role: Role;
let current: Session | null;
let today: Session[];
let toggleResponse: () => Response | Promise<Response>;
let fetchMock: ReturnType<typeof vi.fn>;

const calls = (method: string, path: string) =>
  fetchMock.mock.calls.filter(([url, init]) => (init?.method ?? 'GET') === method && String(url).includes(path));

beforeEach(() => {
  role = 'employee';
  current = null;
  today = [];
  toggleResponse = () => apiError(500, 'INTERNAL_ERROR');
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/auth/me')) return json(200, user(role));
    if (url.endsWith('/users/me/clocks/current')) return json(200, current);
    if (url.includes('/users/me/clocks?')) return json(200, { data: [...today].reverse(), meta: { page: 1, limit: 100, total: today.length } });
    if (url.endsWith('/clocks') && init?.method === 'POST') return toggleResponse();
    return apiError(404, 'NOT_FOUND');
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  queryClient.clear();
  vi.unstubAllGlobals();
});

function renderHome() {
  const router = createMemoryRouter([{ element: <RequireAuth />, children: [{ index: true, element: <HomePage /> }] }]);
  render(
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <ToastProvider>
          <RouterProvider router={router} />
        </ToastProvider>
      </AuthProvider>
    </QueryClientProvider>,
  );
}

const clockButton = (name: string | RegExp) => screen.findByRole('button', { name });
const history = () => screen.getByRole('region', { name: 'Pointages du jour' });

describe('HomePage: clock state', () => {
  it('offers to clock in when nobody has clocked yet', async () => {
    renderHome();

    expect(await clockButton('Pointer mon arrivée')).toBeInTheDocument();
    expect(screen.getByText('Pas encore pointé')).toBeInTheDocument();
    expect(await within(history()).findByText('Aucun pointage aujourd’hui.')).toBeInTheDocument();
    await expectNoA11yViolations(document.body);
  });

  it('puts the button before the time in the DOM, the order shown on screen', async () => {
    renderHome();

    const button = await clockButton('Pointer mon arrivée');
    const time = screen.getByText(/^\d{2}:\d{2}$/, { selector: 'time' });
    expect(button.compareDocumentPosition(time)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('shows the running session and offers to clock out', async () => {
    current = session({});
    today = [current];
    renderHome();

    expect(await clockButton('Pointer mon départ')).toBeInTheDocument();
    expect(screen.getByText('En poste depuis 08:47')).toBeInTheDocument();
    const events = await within(history()).findAllByRole('listitem');
    // The hidden " : " keeps NVDA from reading "DépartEn cours" as one word
    expect(events.map((event) => event.textContent)).toEqual(['Arrivée : 08:47', 'Départ : En cours']);
  });

  it('takes the unclocked team break off a finished day over 6 h only', async () => {
    today = [session({ clockIn: at(9, 0), clockOut: at(17, 0), workedMinutes: 480, status: 'closed', breakMinutes: 60 })];
    renderHome();
    expect(await screen.findByText(/7h00 travaillées aujourd’hui \(pause de 1h00 déduite\)/)).toBeInTheDocument();

    // A second session: the break was clocked
    today = [...today, session({ id: 's2', clockIn: at(18, 0), clockOut: at(18, 30), workedMinutes: 30, status: 'closed', breakMinutes: 60 })];
    await queryClient.invalidateQueries();
    expect(await screen.findByText(/8h30 travaillées aujourd’hui$/)).toBeInTheDocument();
  });

  it('takes nothing off a day declared without break', async () => {
    today = [session({ clockIn: at(9, 0), clockOut: at(15, 30), workedMinutes: 390, status: 'closed', breakMinutes: 60, breakSkipped: true })];
    renderHome();
    expect(await screen.findByText(/6h30 travaillées aujourd’hui$/)).toBeInTheDocument();
  });

  it('lists the closed sessions of the day and the last clock-out', async () => {
    today = [
      session({ id: 's1', clockIn: at(8, 47), clockOut: at(12, 31), workedMinutes: 224, status: 'closed' }),
      session({ id: 's2', clockIn: at(13, 30), clockOut: at(17, 0), workedMinutes: 210, status: 'closed' }),
    ];
    renderHome();

    expect(await screen.findByText('Hors poste · dernier départ 17:00')).toBeInTheDocument();
    expect(screen.getByText(/7h14 travaillées aujourd’hui/)).toBeInTheDocument();
    const events = within(history()).getAllByRole('listitem');
    expect(events.map((event) => event.textContent)).toEqual(['Arrivée : 08:47', 'Départ : 12:31', 'Arrivée : 13:30', 'Départ : 17:00']);
  });

  it('offers to clock in after a forgotten clock-out and explains it', async () => {
    current = session({ clockIn: '2026-10-23T07:00:00.000Z', status: 'anomaly' });
    renderHome();

    expect(await clockButton('Pointer mon arrivée')).toBeInTheDocument();
    expect(screen.getByText(/Votre départ du 23 octobre n’a pas été pointé/)).toBeInTheDocument();
  });

  it('does not offer to clock to the admin', async () => {
    role = 'admin';
    renderHome();

    expect(await screen.findByText('Le pointage est réservé aux employés et aux managers.')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(calls('GET', '/clocks')).toHaveLength(0);
  });

  it('lets the user retry when the state cannot be loaded', async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url.endsWith('/auth/me') ? json(200, user('employee')) : apiError(403, 'FORBIDDEN'),
    );
    renderHome();

    expect(await screen.findByRole('button', { name: 'Réessayer' })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Impossible de récupérer votre pointage');
  });
});

describe('HomePage: clocking', () => {
  it('clocks in, announces the server time and switches to clock-out', async () => {
    const created = session({ clockIn: at(9, 2) });
    toggleResponse = () => {
      current = created;
      today = [created];
      return json(201, created);
    };
    renderHome();

    await userEvent.click(await clockButton('Pointer mon arrivée'));

    expect(await screen.findByText('Arrivée enregistrée à 09:02')).toBeInTheDocument();
    expect(await clockButton('Pointer mon départ')).toHaveFocus();
    expect(calls('POST', '/clocks')).toHaveLength(1);
  });

  it('clocks out and announces it', async () => {
    current = session({});
    today = [current];
    const closed = session({ clockOut: at(17, 30), workedMinutes: 523, status: 'closed' });
    toggleResponse = () => {
      current = null;
      today = [closed];
      return json(200, closed);
    };
    renderHome();

    await userEvent.click(await clockButton('Pointer mon départ'));

    expect(await screen.findByText('Départ enregistré à 17:30')).toBeInTheDocument();
    expect(await clockButton('Pointer mon arrivée')).toHaveFocus();
  });

  describe('break question', () => {
    // Wednesday 23 December 2026, 15:00: every session below is in the past
    const NOW = new Date(2026, 11, 23, 15, 0);
    const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000).toISOString();

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(NOW);
    });
    afterEach(() => vi.useRealTimers());

    // Open for 7 h, the only session of its day, in a team with a 1 h break
    const longDay = (workedMinutes = 420) => {
      current = session({ clockIn: hoursAgo(7), breakMinutes: 60 });
      today = [current];
      toggleResponse = () => {
        const body = JSON.parse(String(calls('POST', '/clocks').at(-1)![1]!.body));
        return json(200, { ...current, clockOut: at(17, 30), workedMinutes, status: 'closed', breakSkipped: !body.breakTaken });
      };
    };
    const postedBodies = () => calls('POST', '/clocks').map(([, init]) => JSON.parse(String(init!.body)));

    it.each([
      ['Oui, la déduire', true, 'Départ enregistré à 17:30, pause de 1h00 déduite'],
      ['Non, j’ai travaillé sans pause', false, 'Départ enregistré à 17:30, journée sans pause'],
    ])('asks before clocking out, then sends "%s"', async (answer, breakTaken, toast) => {
      longDay();
      renderHome();
      await userEvent.click(await clockButton('Pointer mon départ'));

      const question = screen.getByRole('group', { name: /Avez-vous pris votre pause de 1h00/ });
      expect(question).toHaveFocus();
      expect(calls('POST', '/clocks')).toHaveLength(0);
      await expectNoA11yViolations(document.body);

      await userEvent.click(within(question).getByRole('button', { name: answer }));
      expect(await screen.findByText(toast)).toBeInTheDocument();
      expect(postedBodies()).toEqual([{ breakTaken }]);
      // The answer buttons are gone: the focus goes back to the clock button
      await waitFor(() => expect(screen.getByRole('button', { name: /^Pointer mon/ })).toHaveFocus());
    });

    it('announces no deduction the server did not make', async () => {
      // The server counted 6 h: its clock is the reference
      longDay(360);
      renderHome();
      await userEvent.click(await clockButton('Pointer mon départ'));
      await userEvent.click(screen.getByRole('button', { name: 'Oui, la déduire' }));
      expect(await screen.findByText('Départ enregistré à 17:30')).toBeInTheDocument();
    });

    it('cancels without clocking out and gives the focus back', async () => {
      longDay();
      renderHome();
      await userEvent.click(await clockButton('Pointer mon départ'));
      await userEvent.click(screen.getByRole('button', { name: 'Annuler' }));
      await waitFor(() => expect(screen.getByRole('button', { name: 'Pointer mon départ' })).toHaveFocus());
      expect(calls('POST', '/clocks')).toHaveLength(0);
    });

    it('reads the sessions of the clock-in day for a session started before midnight', async () => {
      vi.setSystemTime(new Date(2026, 11, 23, 3, 0));
      current = session({ clockIn: new Date(2026, 11, 22, 20, 0).toISOString(), breakMinutes: 60 });
      today = [current];
      renderHome();
      await userEvent.click(await clockButton('Pointer mon départ'));
      expect(screen.getByRole('group', { name: /Avez-vous pris votre pause/ })).toBeInTheDocument();
      expect(calls('GET', '/users/me/clocks?from=2026-12-22&to=2026-12-22')).toHaveLength(1);
    });

    it.each([
      ['a day of 6 h or less', 6, 60, false],
      ['a team without break', 7, 0, false],
      ['a break already clocked', 7, 60, true],
    ])('does not ask for %s', async (_label, hours, breakMinutes, clocked) => {
      current = session({ clockIn: hoursAgo(hours), breakMinutes });
      today = clocked ? [session({ id: 's0', status: 'closed', clockOut: current.clockIn }), current] : [current];
      toggleResponse = () => json(200, { ...current, clockOut: at(17, 30), status: 'closed' });
      renderHome();
      await userEvent.click(await clockButton('Pointer mon départ'));
      await waitFor(() => expect(calls('POST', '/clocks')).toHaveLength(1));
      expect(screen.queryByRole('group')).not.toBeInTheDocument();
    });
  });

  it('sends a single request when the button is clicked twice', async () => {
    let resolveToggle!: (response: Response) => void;
    toggleResponse = () => new Promise((resolve) => (resolveToggle = resolve));
    renderHome();

    const button = await clockButton('Pointer mon arrivée');
    await userEvent.dblClick(button);
    expect(button).toHaveAttribute('aria-busy', 'true');
    await userEvent.click(button);

    expect(calls('POST', '/clocks')).toHaveLength(1);
    resolveToggle(json(201, session({ clockIn: at(9, 2) })));
    expect(await screen.findByText('Arrivée enregistrée à 09:02')).toBeInTheDocument();
  });

  it('reloads the state and explains a 409', async () => {
    toggleResponse = () => {
      // A concurrent request clocked in first
      current = session({});
      today = [current];
      return apiError(409, 'CONFLICT');
    };
    renderHome();
    await clockButton('Pointer mon arrivée');
    const currentCalls = calls('GET', '/clocks/current').length;

    await userEvent.click(screen.getByRole('button', { name: 'Pointer mon arrivée' }));

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Un autre pointage était en cours'));
    expect(await clockButton('Pointer mon départ')).toBeInTheDocument();
    expect(calls('GET', '/clocks/current').length).toBeGreaterThan(currentCalls);
  });

  it('explains any other failure and clears it on the next success', async () => {
    renderHome();

    await userEvent.click(await clockButton('Pointer mon arrivée'));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Pointage impossible pour le moment'));
    expect(screen.getByRole('button', { name: 'Pointer mon arrivée' })).toHaveFocus();
    await expectNoA11yViolations(document.body);

    toggleResponse = () => json(201, session({ clockIn: at(9, 2) }));
    await userEvent.click(screen.getByRole('button', { name: 'Pointer mon arrivée' }));

    await waitFor(() => expect(screen.getByRole('alert')).toBeEmptyDOMElement());
  });
});
