import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import AuthProvider from '../../../src/auth/AuthProvider';
import type { Role } from '../../../src/auth/auth-context';
import { RequireAuth } from '../../../src/auth/guards';
import { ToastProvider } from '../../../src/components/ui';
import type { Leave, LeaveStatus, ManagedLeave } from '../../../src/lib/leaves';
import { MY_CLOCKS_KEY } from '../../../src/lib/clocks';
import { queryClient } from '../../../src/lib/queryClient';
import { TEAMS_KEY } from '../../../src/lib/team';
import LeavesPage from '../../../src/pages/LeavesPage';
import { expectNoA11yViolations } from '../components/ui/axe';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const apiError = (status: number, code: string, message = code) => json(status, { error: { code, message } });
const pageOf = (data: unknown[]) => json(200, { data, meta: { page: 1, limit: 20, total: data.length } });

const leave = (id: string, startDate: string, endDate: string, status: LeaveStatus): Leave => ({
  id,
  userId: 'me',
  startDate,
  endDate,
  status,
  approvedBy: null,
  createdAt: '2026-12-01T09:00:00Z',
});

let role: Role;
let mine: Leave[];
let managed: ManagedLeave[];
let writeError: (() => Response) | undefined;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 21, 15, 0));
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  role = 'employee';
  writeError = undefined;
  mine = [
    leave('l1', '2026-12-28', '2026-12-31', 'pending'),
    leave('l2', '2026-12-21', '2026-12-21', 'approved'),
    leave('l3', '2026-12-22', '2026-12-22', 'approved'),
    leave('l4', '2026-11-02', '2026-11-06', 'rejected'),
  ];
  managed = [
    { ...leave('m1', '2026-12-28', '2026-12-31', 'pending'), userId: 'u1', user: { id: 'u1', firstName: 'Bruno', lastName: 'Martin' } },
  ];
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/auth/me'))
      return json(200, { id: 'me', firstName: 'Nadia', lastName: 'Benali', email: 'nadia@trinity.market', role });
    if (init?.method !== 'GET' && writeError) return writeError();
    if (url.includes('/users/me/leaves?')) return pageOf(mine);
    if (url.includes('/leaves?')) {
      const status = new URLSearchParams(url.split('?')[1]).get('status');
      return pageOf(managed.filter((item) => item.status === status));
    }
    if (init?.method === 'POST') {
      const body = JSON.parse(String(init.body));
      const created = leave('new', body.startDate, body.endDate, 'pending');
      mine = [created, ...mine];
      return json(201, created);
    }
    if (init?.method === 'PUT') {
      const { status } = JSON.parse(String(init.body));
      managed = managed.map((item) => (url.endsWith(item.id) ? { ...item, status } : item));
      return json(200, managed[0]);
    }
    if (init?.method === 'DELETE') {
      mine = mine.filter((item) => !url.endsWith(item.id));
      return new Response(null, { status: 204 });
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

function renderPage() {
  const router = createMemoryRouter(
    [{ element: <RequireAuth />, children: [{ path: 'conges', element: <LeavesPage /> }] }],
    { initialEntries: ['/conges'] },
  );
  return render(
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <ToastProvider>
          <RouterProvider router={router} />
        </ToastProvider>
      </AuthProvider>
    </QueryClientProvider>,
  );
}

const writes = () => fetchMock.mock.calls.filter(([, init]) => init?.method !== 'GET');
const myRow = async (period: string) => {
  const table = await screen.findByRole('table', { name: 'Liste de mes congés' });
  return within(table).getByText(period).closest('tr')!;
};

async function declare(start: string, end: string) {
  await userEvent.type(await screen.findByLabelText(/Premier jour/), start);
  await userEvent.type(screen.getByLabelText(/Dernier jour/), end);
  await userEvent.click(screen.getByRole('button', { name: 'Envoyer la demande' }));
}

describe('LeavesPage, employee', () => {
  it('shows only their own leaves, without accessibility violation', async () => {
    const { container } = renderPage();
    expect(within(await myRow('28 déc. 2026 - 31 déc. 2026')).getByText('En attente')).toBeInTheDocument();
    expect(screen.queryByText('Congés à valider')).not.toBeInTheDocument();
    await expectNoA11yViolations(container);
  });

  it('offers to cancel a pending leave or an approved one still to come', async () => {
    renderPage();
    expect(within(await myRow('28 déc. 2026 - 31 déc. 2026')).getByRole('button')).toBeInTheDocument();
    expect(within(await myRow('22 déc. 2026')).getByRole('button')).toBeInTheDocument();
    expect(within(await myRow('21 déc. 2026')).queryByRole('button')).not.toBeInTheDocument();
    expect(within(await myRow('2 nov. 2026 - 6 nov. 2026')).queryByRole('button')).not.toBeInTheDocument();
  });

  it('sends the request, refreshes the list and empties the form', async () => {
    renderPage();
    await declare('2027-01-04', '2027-01-08');
    expect(await screen.findByText('Demande envoyée : 4 janv. 2027 - 8 janv. 2027')).toBeInTheDocument();
    expect(JSON.parse(writes()[0][1].body)).toEqual({ startDate: '2027-01-04', endDate: '2027-01-08' });
    await waitFor(async () => expect(await myRow('4 janv. 2027 - 8 janv. 2027')).toBeInTheDocument());
    expect(screen.getByLabelText(/Premier jour/)).toHaveValue('');
  });

  it('checks the dates before sending', async () => {
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Envoyer la demande' }));
    expect(screen.getByText('Indiquez le premier jour.')).toBeInTheDocument();
    expect(screen.getByLabelText(/Premier jour/)).toHaveFocus();
    await declare('2027-01-08', '2027-01-04');
    expect(screen.getByText('Le dernier jour ne peut pas être avant le premier.')).toBeInTheDocument();
    expect(screen.getByLabelText(/Dernier jour/)).toHaveFocus();
    expect(writes()).toHaveLength(0);
  });

  it('refuses a year typed on two digits', async () => {
    renderPage();
    await declare('0026-12-28', '0026-12-28');
    expect(screen.getByText(/Indiquez l’année sur 4 chiffres/)).toBeInTheDocument();
    expect(writes()).toHaveLength(0);
  });

  it('shows an overlap refused by the API and keeps the dates', async () => {
    writeError = () => apiError(409, 'CONFLICT', 'Ce congé en chevauche un autre');
    renderPage();
    await declare('2026-12-28', '2026-12-29');
    expect(await screen.findByText('Ce congé en chevauche un autre')).toBeInTheDocument();
    expect(screen.getByLabelText(/Premier jour/)).toHaveValue('2026-12-28');
  });

  it('cancels a leave and moves the focus to the title', async () => {
    renderPage();
    await userEvent.click(within(await myRow('28 déc. 2026 - 31 déc. 2026')).getByRole('button'));
    await waitFor(() => expect(screen.queryByText('28 déc. 2026 - 31 déc. 2026')).not.toBeInTheDocument());
    expect(screen.getByRole('heading', { name: 'Mes congés' })).toHaveFocus();
  });
});

describe('LeavesPage, manager and admin', () => {
  it('announces both lists while they load', async () => {
    role = 'manager';
    const answer = fetchMock.getMockImplementation() as (url: string, init?: RequestInit) => Promise<Response>;
    fetchMock.mockImplementation((url: string, init?: RequestInit) =>
      url.includes('leaves?') ? new Promise<Response>(() => {}) : answer(url, init),
    );
    renderPage();
    expect(await screen.findByText('Chargement de vos congés…')).toHaveAttribute('role', 'status');
    expect(screen.getByText('Chargement des congés…')).toHaveAttribute('role', 'status');
  });

  it('approves a leave, which then shows under "Approuvés"', async () => {
    role = 'manager';
    const { container } = renderPage();
    const button = await screen.findByRole('button', { name: /^Approuver le congé de Bruno Martin/ });
    await expectNoA11yViolations(container);
    await userEvent.click(button);

    expect(await screen.findByText('Congé de Bruno Martin approuvé')).toBeInTheDocument();
    expect(JSON.parse(writes()[0][1].body)).toEqual({ status: 'approved' });
    expect(await screen.findByText('Aucun congé avec ce statut.')).toBeInTheDocument();

    await userEvent.selectOptions(screen.getByLabelText('Statut'), 'Approuvés');
    expect(await screen.findByRole('button', { name: /^Refuser/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Approuver/ })).not.toBeInTheDocument();
  });

  it("marks the manager's own leave, which they can approve", async () => {
    role = 'manager';
    managed = [{ ...leave('m2', '2026-12-28', '2026-12-31', 'pending'), user: { id: 'me', firstName: 'Nadia', lastName: 'Benali' } }];
    renderPage();
    expect(await screen.findByText('Nadia Benali (vous)')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^Approuver/ }));
    expect(await screen.findByText('Congé de Nadia Benali approuvé')).toBeInTheDocument();
  });

  it('refreshes the team KPIs and "Mes heures" after a decision', async () => {
    role = 'manager';
    const keys = [[...TEAMS_KEY, 'team-a', 'report'], [...MY_CLOCKS_KEY, 'summary']];
    keys.forEach((key) => queryClient.setQueryData(key, {}));
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: /^Approuver/ }));
    await waitFor(() =>
      expect(keys.map((key) => queryClient.getQueryState(key)?.isInvalidated)).toEqual([true, true]),
    );
  });

  it('shows why a decision was refused', async () => {
    role = 'manager';
    writeError = () => apiError(404, 'NOT_FOUND', 'Congé introuvable');
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: /^Refuser/ }));
    expect(await screen.findByText('Congé introuvable')).toBeInTheDocument();
  });

  it('gives the admin the approvals only: they have no leave', async () => {
    role = 'admin';
    renderPage();
    expect(await screen.findByRole('table', { name: 'Congés des salariés' })).toBeInTheDocument();
    expect(screen.queryByText('Déclarer un congé')).not.toBeInTheDocument();
  });
});
