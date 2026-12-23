import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach, type Mock } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { UserRole } from '@prisma/client';
import app from '../../../src/app';
import prisma from '../../../src/lib/prisma';
import { ACCESS_TOKEN_COOKIE, signAccessToken } from '../../../src/lib/jwt';
import { apiLimiter, userLimiter } from '../../../src/middlewares/rateLimit';

// The real app (middlewares, routes, controllers, services), with the database mocked
vi.mock('../../../src/lib/prisma', () => ({
  default: {
    team: { findUnique: vi.fn(), findMany: vi.fn() },
    clock: { findMany: vi.fn() },
    leave: { findMany: vi.fn().mockResolvedValue([]) },
  },
}));

const findTeamMock = prisma.team.findUnique as unknown as Mock;
const findTeamsMock = prisma.team.findMany as unknown as Mock;
const findClocksMock = prisma.clock.findMany as unknown as Mock;

const SECRET = 'test-secret-that-is-at-least-32-characters';
// Wednesday 4 November 2026: October is over
const NOW = new Date('2026-11-04T12:00:00Z');
const OLD = new Date('2026-01-01T00:00:00Z');

const SUPPORT = 'c0ffee00-0000-4000-8000-000000000001';
const SALES = 'c0ffee00-0000-4000-8000-000000000003';
const UNKNOWN_TEAM = 'c0ffee00-0000-4000-8000-000000000002';
const NADIA = '33333333-3333-4333-8333-333333333333';
const OTHER_MANAGER = '66666666-6666-4666-8666-666666666666';
const ADMIN = '44444444-4444-4444-8444-444444444444';
const CAMILLE = '11111111-1111-4111-8111-111111111111';
const BRUNO = '22222222-2222-4222-8222-222222222222';

const member = (id: string) => ({ user: { id, createdAt: OLD } });
const support = { id: SUPPORT, name: 'Support', managerId: NADIA, members: [member(CAMILLE), member(BRUNO)] };
const sales = { id: SALES, name: 'Ventes', managerId: OTHER_MANAGER, members: [member(CAMILLE)] };

// Closed session of `minutes` from clockIn
const dbClock = (userId: string, clockIn: string, minutes: number) => ({
  userId,
  clockIn: new Date(clockIn),
  clockOut: new Date(new Date(clockIn).getTime() + minutes * 60_000),
  correctedById: null,
});

// Week 41: Camille 5 × 8 h at 09:00 (on time, 300 overtime), Bruno 5 × 7 h at 10:00 (late)
const W41 = ['2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09'];
const clocks = [
  ...W41.map(d => dbClock(CAMILLE, `${d}T07:00:00Z`, 480)),
  ...W41.map(d => dbClock(BRUNO, `${d}T08:00:00Z`, 420)),
];

let server: Server;
let baseUrl: string;

beforeAll(() => {
  server = app.listen(0);
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.close();
});

beforeEach(async () => {
  vi.clearAllMocks();
  await Promise.all([NADIA, OTHER_MANAGER, ADMIN, CAMILLE].map(id => userLimiter.resetKey(`user:${id}`)));
  await apiLimiter.resetKey('127.0.0.1');
  // Only Date is faked: timers stay real so fetch and the server keep working
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  vi.stubEnv('JWT_SECRET', SECRET);
  vi.stubEnv('APP_TIMEZONE', 'Europe/Paris');
  vi.stubEnv('WORKDAY_START', '09:00');
  vi.stubEnv('LATE_TOLERANCE_MINUTES', '5');
  vi.stubEnv('WEEKLY_REFERENCE_HOURS', '35');
  // Answers both the team lookup and the managerId lookup of isTeamManager
  findTeamMock.mockImplementation(async ({ where }: { where: { id: string } }) =>
    [support, sales].find(team => team.id === where.id) ?? null
  );
  findTeamsMock.mockImplementation(async ({ where }: { where: { managerId?: string } }) =>
    [support, sales].filter(team => !where.managerId || team.managerId === where.managerId)
  );
  findClocksMock.mockImplementation(async ({ where }: { where: { userId: { in: string[] } } }) =>
    clocks.filter(c => where.userId.in.includes(c.userId))
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

type Caller = { id: string; role: UserRole } | null;

const nadia: Caller = { id: NADIA, role: 'manager' };
const otherManager: Caller = { id: OTHER_MANAGER, role: 'manager' };
const admin: Caller = { id: ADMIN, role: 'admin' };
const camille: Caller = { id: CAMILLE, role: 'employee' };

const get = async (caller: Caller, query = 'from=2026-10-01&to=2026-10-31') => {
  const headers: Record<string, string> = {};
  if (caller) headers.cookie = `${ACCESS_TOKEN_COOKIE}=${signAccessToken(caller)}`;
  const res = await fetch(`${baseUrl}/api/v1/reports?${query}`, { headers });
  return { status: res.status, body: await res.json() };
};

describe('GET /reports: access', () => {
  it('answers 401 without session', async () => {
    expect((await get(null)).status).toBe(401);
  });

  it('answers 403 to an employee, without any lookup', async () => {
    const res = await get(camille);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
    expect(findTeamsMock).not.toHaveBeenCalled();
    expect(findTeamMock).not.toHaveBeenCalled();
  });

  it('answers 404 for an unknown team', async () => {
    const res = await get(nadia, `from=2026-10-01&to=2026-10-31&teamId=${UNKNOWN_TEAM}`);
    expect(res.status).toBe(404);
    expect(res.body.error).toMatchObject({ code: 'NOT_FOUND', message: 'Équipe introuvable' });
  });

  it("answers 403 for another manager's team, without reading clocks", async () => {
    const res = await get(nadia, `from=2026-10-01&to=2026-10-31&teamId=${SALES}`);
    expect(res.status).toBe(403);
    expect(findClocksMock).not.toHaveBeenCalled();
  });

  it.each([
    ['to=2026-10-31', 'from'],
    ['from=2026-10-31&to=2026-10-01', 'to'],
    ['from=2026-01-01&to=2027-01-02', 'to'],
    ['from=2026-10-01&to=2026-10-31&teamId=abc', 'teamId'],
  ])('answers 400 on invalid input (%s)', async (query, field) => {
    const res = await get(nadia, query);
    expect(res.status).toBe(400);
    expect(res.body.error.details.map((d: { field: string }) => d.field)).toContain(field);
  });
});

describe('GET /reports: content', () => {
  it("covers the manager's teams only, in the contract format", async () => {
    const res = await get(nadia);
    expect(res.status).toBe(200);
    expect(findTeamsMock).toHaveBeenCalledWith(expect.objectContaining({ where: { managerId: NADIA } }));
    expect(res.body).toEqual({
      from: '2026-10-01',
      to: '2026-10-31',
      scope: { teamId: null, employees: 2 },
      kpis: {
        punctualityRate: { value: 50, unit: 'percent' },
        overtimeMinutes: { value: 300, unit: 'minutes' },
      },
      byTeam: [{ teamId: SUPPORT, name: 'Support', punctualityRate: 50, overtimeMinutes: 300 }],
    });
  });

  it('covers every team for the admin, counting a member of two teams once', async () => {
    const res = await get(admin);
    expect(findTeamsMock).toHaveBeenCalledWith(expect.objectContaining({ where: {} }));
    expect(res.body.scope).toEqual({ teamId: null, employees: 2 });
    expect(res.body.kpis.overtimeMinutes.value).toBe(300);
    expect(res.body.byTeam).toEqual([
      { teamId: SUPPORT, name: 'Support', punctualityRate: 50, overtimeMinutes: 300 },
      { teamId: SALES, name: 'Ventes', punctualityRate: 100, overtimeMinutes: 300 },
    ]);
  });

  it('restricts the report to the requested team', async () => {
    const res = await get(otherManager, `from=2026-10-01&to=2026-10-31&teamId=${SALES}`);
    expect(res.status).toBe(200);
    expect(res.body.scope).toEqual({ teamId: SALES, employees: 1 });
    expect(res.body.kpis.punctualityRate.value).toBe(100);
    expect(res.body.byTeam).toHaveLength(1);
  });

  it('answers null values and no team to a manager without team', async () => {
    findTeamsMock.mockResolvedValue([]);
    const res = await get(nadia);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      scope: { teamId: null, employees: 0 },
      kpis: { punctualityRate: { value: null }, overtimeMinutes: { value: null } },
      byTeam: [],
    });
    expect(findClocksMock).not.toHaveBeenCalled();
  });
});
