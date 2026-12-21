import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach, type Mock } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { UserRole } from '@prisma/client';
import app from '../../../src/app';
import prisma from '../../../src/lib/prisma';
import { ACCESS_TOKEN_COOKIE, signAccessToken } from '../../../src/lib/jwt';
import { apiLimiter, USER_LIMIT_PER_MINUTE, userLimiter } from '../../../src/middlewares/rateLimit';

// The real app (middlewares, routes, controllers, services), with the database mocked
vi.mock('../../../src/lib/prisma', () => ({
  default: {
    team: { findUnique: vi.fn() },
    clock: { findMany: vi.fn(), count: vi.fn() },
    $queryRaw: vi.fn(),
  },
}));

const findTeamMock = prisma.team.findUnique as unknown as Mock;
const findManyMock = prisma.clock.findMany as unknown as Mock;
const countMock = prisma.clock.count as unknown as Mock;
const queryRawMock = prisma.$queryRaw as unknown as Mock;

const SECRET = 'test-secret-that-is-at-least-32-characters';
const NOW = new Date('2026-11-04T12:00:00Z');

const TEAM = 'c0ffee00-0000-4000-8000-000000000001';
const UNKNOWN_TEAM = 'c0ffee00-0000-4000-8000-000000000002';
const NADIA = '33333333-3333-4333-8333-333333333333';
const OTHER_MANAGER = '66666666-6666-4666-8666-666666666666';
const ADMIN = '44444444-4444-4444-8444-444444444444';
const CAMILLE = '11111111-1111-4111-8111-111111111111';
const BRUNO = '22222222-2222-4222-8222-222222222222';

const members = [
  { user: { id: CAMILLE, firstName: 'Camille', lastName: 'Durand' } },
  { user: { id: BRUNO, firstName: 'Bruno', lastName: 'Martin' } },
];

const dbClock = (id: string, userId: string, clockIn: string, clockOut: string | null) => ({
  id,
  userId,
  clockIn: new Date(clockIn),
  clockOut: clockOut ? new Date(clockOut) : null,
  correctedById: null,
  createdAt: new Date(clockIn),
  updatedAt: new Date(clockIn),
});

let server: Server;
let baseUrl: string;

beforeAll(() => {
  server = app.listen(0);
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.close();
});

// The database picks the ids and counts them (rule tested in tests/db), then the page is loaded
const mockStatusRows = (rows: { id: string }[], total = rows.length) => {
  queryRawMock.mockResolvedValueOnce(rows.map(({ id }) => ({ id }))).mockResolvedValueOnce([{ total }]);
  findManyMock.mockResolvedValue(rows);
};

beforeEach(async () => {
  vi.clearAllMocks();
  await Promise.all([NADIA, OTHER_MANAGER, ADMIN, CAMILLE].map(id => userLimiter.resetKey(`user:${id}`)));
  await apiLimiter.resetKey('127.0.0.1');
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  vi.stubEnv('JWT_SECRET', SECRET);
  vi.stubEnv('APP_TIMEZONE', 'Europe/Paris');
  vi.stubEnv('ANOMALY_THRESHOLD_HOURS', '14');
  // Answers both the members lookup and the managerId lookup of isTeamManager
  findTeamMock.mockImplementation(async ({ where }: { where: { id: string } }) =>
    where.id === TEAM ? { managerId: NADIA, members } : null
  );
  findManyMock.mockResolvedValue([]);
  countMock.mockResolvedValue(0);
  queryRawMock.mockImplementation(async query => (query.sql.includes('COUNT') ? [{ total: 0 }] : []));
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

const get = async (caller: Caller, path: string) => {
  const headers: Record<string, string> = {};
  if (caller) headers.cookie = `${ACCESS_TOKEN_COOKIE}=${signAccessToken(caller)}`;
  const res = await fetch(`${baseUrl}/api/v1${path}`, { headers });
  return { status: res.status, body: await res.json() };
};

const clocksPath = (teamId = TEAM, query = 'status=anomaly') => `/teams/${teamId}/clocks?${query}`;

describe('GET /teams/:id/clocks: access', () => {
  it('answers 401 without session', async () => {
    expect((await get(null, clocksPath())).status).toBe(401);
  });

  it('answers 403 to an employee, without any lookup', async () => {
    const res = await get(camille, clocksPath());
    expect(res.status).toBe(403);
    expect(findTeamMock).not.toHaveBeenCalled();
  });

  it('answers 404 for an unknown team', async () => {
    const res = await get(nadia, clocksPath(UNKNOWN_TEAM));
    expect(res.status).toBe(404);
    expect(res.body.error).toMatchObject({ code: 'NOT_FOUND', message: 'Équipe introuvable' });
  });

  it('answers 403 to the manager of another team, without reading clocks', async () => {
    const res = await get(otherManager, clocksPath());
    expect(res.status).toBe(403);
    expect(findManyMock).not.toHaveBeenCalled();
  });

  it('lets the manager of the team and the admin read', async () => {
    expect((await get(nadia, clocksPath())).status).toBe(200);
    expect((await get(admin, clocksPath())).status).toBe(200);
  });

  it.each([
    ['not-a-uuid', 'status=anomaly', 'id'],
    [TEAM, 'status=forgotten', 'status'],
    [TEAM, 'from=2026-10-31&to=2026-10-01', 'to'],
    [TEAM, 'limit=101', 'limit'],
  ])('answers 400 on invalid input (%s?%s)', async (teamId, query, field) => {
    const res = await get(nadia, clocksPath(teamId, query));
    expect(res.status).toBe(400);
    expect(res.body.error.details.map((d: { field: string }) => d.field)).toContain(field);
    expect(findTeamMock).not.toHaveBeenCalled();
  });
});

describe('GET /teams/:id/clocks', () => {
  it('lists the anomalies of every member with their name, most recent first', async () => {
    mockStatusRows([
      // Still open after 3 days: anomaly
      dbClock('c3', BRUNO, '2026-11-01T07:00:00Z', null),
      // 20 h, never corrected: anomaly
      dbClock('c1', CAMILLE, '2026-10-28T07:00:00Z', '2026-10-29T03:00:00Z'),
    ]);

    const res = await get(nadia, clocksPath(TEAM, 'status=anomaly&from=2026-10-01&to=2026-11-04'));

    expect(res.status).toBe(200);
    expect(res.body.meta).toEqual({ page: 1, limit: 20, total: 2 });
    expect(res.body.data).toEqual([
      expect.objectContaining({
        id: 'c3',
        userId: BRUNO,
        status: 'anomaly',
        clockOut: null,
        user: { id: BRUNO, firstName: 'Bruno', lastName: 'Martin' },
      }),
      expect.objectContaining({
        id: 'c1',
        userId: CAMILLE,
        status: 'anomaly',
        user: { id: CAMILLE, firstName: 'Camille', lastName: 'Durand' },
      }),
    ]);
    // The whole team at once: its page of ids and their count
    expect(queryRawMock).toHaveBeenCalledTimes(2);
    expect(queryRawMock.mock.calls[0][0].values.slice(0, 3)).toEqual([
      [CAMILLE, BRUNO],
      new Date('2026-09-30T22:00:00Z'),
      new Date('2026-11-04T23:00:00Z'),
    ]);
  });

  it('answers an empty page for a team without members, without reading clocks', async () => {
    findTeamMock.mockResolvedValue({ managerId: NADIA, members: [] });
    const res = await get(nadia, clocksPath());
    expect(res.body).toEqual({ data: [], meta: { page: 1, limit: 20, total: 0 } });
    expect(findManyMock).not.toHaveBeenCalled();
  });
});

describe('GET /teams/:id/clocks: rate limiting', () => {
  it('answers 429 RATE_LIMITED past the limit for the same user', async () => {
    for (let i = 0; i < USER_LIMIT_PER_MINUTE; i++) {
      expect((await get(nadia, clocksPath())).status).toBe(200);
    }
    const res = await get(nadia, clocksPath());
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
  });
});
