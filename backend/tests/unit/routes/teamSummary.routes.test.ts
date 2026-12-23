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
    clock: { findMany: vi.fn() },
    leave: { findMany: vi.fn().mockResolvedValue([]) },
  },
}));

const findTeamMock = prisma.team.findUnique as unknown as Mock;
const findManyMock = prisma.clock.findMany as unknown as Mock;

const SECRET = 'test-secret-that-is-at-least-32-characters';
// Wednesday 4 November 2026: October is over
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

// Closed session of `minutes` from clockIn
const dbClock = (userId: string, clockIn: string, minutes: number) => ({
  userId,
  clockIn: new Date(clockIn),
  clockOut: new Date(new Date(clockIn).getTime() + minutes * 60_000),
  correctedById: null,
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

beforeEach(async () => {
  vi.clearAllMocks();
  // The limiter keeps its counters across tests: every test starts with a fresh quota
  await Promise.all([NADIA, OTHER_MANAGER, ADMIN, CAMILLE].map(id => userLimiter.resetKey(`user:${id}`)));
  await apiLimiter.resetKey('127.0.0.1');
  // Only Date is faked: timers stay real so fetch and the server keep working
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  vi.stubEnv('JWT_SECRET', SECRET);
  vi.stubEnv('APP_TIMEZONE', 'Europe/Paris');
  // Answers both the members lookup and the managerId lookup of isTeamManager
  findTeamMock.mockImplementation(async ({ where }: { where: { id: string } }) =>
    where.id === TEAM ? { managerId: NADIA, members } : null
  );
  findManyMock.mockResolvedValue([]);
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

const summaryPath = (teamId = TEAM, query = 'from=2026-10-01&to=2026-10-31') =>
  `/teams/${teamId}/summary?${query}`;

describe('GET /teams/:id/summary: access', () => {
  it('answers 401 without session', async () => {
    const res = await get(null, summaryPath());
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('answers 403 to an employee, without any lookup', async () => {
    const res = await get(camille, summaryPath());
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
    expect(findTeamMock).not.toHaveBeenCalled();
  });

  it('answers 404 for an unknown team', async () => {
    const res = await get(nadia, summaryPath(UNKNOWN_TEAM));
    expect(res.status).toBe(404);
    expect(res.body.error).toMatchObject({ code: 'NOT_FOUND', message: 'Équipe introuvable' });
    expect(findManyMock).not.toHaveBeenCalled();
  });

  it('answers 404 to the admin for an unknown team', async () => {
    expect((await get(admin, summaryPath(UNKNOWN_TEAM))).status).toBe(404);
  });

  it('answers 403 to the manager of another team, without reading clocks', async () => {
    const res = await get(otherManager, summaryPath());
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
    expect(findManyMock).not.toHaveBeenCalled();
  });

  it('lets the manager of the team and the admin read', async () => {
    expect((await get(nadia, summaryPath())).status).toBe(200);
    expect((await get(admin, summaryPath())).status).toBe(200);
  });

  it.each([
    ['not-a-uuid', 'from=2026-10-01&to=2026-10-31', 'id'],
    [TEAM, 'to=2026-10-31', 'from'],
    [TEAM, 'from=2026-10-01', 'to'],
    [TEAM, 'from=2026-10-31&to=2026-10-01', 'to'],
    [TEAM, 'from=2026-01-01&to=2027-01-02', 'to'], // 367 days, both bounds included
    [TEAM, 'from=01/10/2026&to=2026-10-31', 'from'],
  ])('answers 400 on invalid input (%s?%s)', async (teamId, query, field) => {
    const res = await get(nadia, summaryPath(teamId, query));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details.map((d: { field: string }) => d.field)).toContain(field);
    expect(findTeamMock).not.toHaveBeenCalled();
  });
});

describe('GET /teams/:id/summary', () => {
  it('answers the averages of the contract, members in the team order', async () => {
    findManyMock.mockResolvedValue([
      // Camille: Monday to Friday of week 41, 7 h a day
      ...['05', '06', '07', '08', '09'].map(d => dbClock(CAMILLE, `2026-10-${d}T07:00:00Z`, 420)),
      // Bruno: one day of 6 h in week 41
      dbClock(BRUNO, '2026-10-05T07:00:00Z', 360),
    ]);

    const res = await get(nadia, summaryPath());

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      teamId: TEAM,
      from: '2026-10-01',
      to: '2026-10-31',
      // (5 x 420 + 360) / 6 days
      averageDailyMinutes: 410,
      // Weeks 41 to 43: (2100 + 0 + 0 + 360 + 0 + 0) / 6
      averageWeeklyMinutes: 410,
      members: [
        { userId: CAMILLE, firstName: 'Camille', lastName: 'Durand', averageDailyMinutes: 420, averageWeeklyMinutes: 700, daysWithoutBreak: 0 },
        { userId: BRUNO, firstName: 'Bruno', lastName: 'Martin', averageDailyMinutes: 360, averageWeeklyMinutes: 120, daysWithoutBreak: 0 },
      ],
    });
  });

  it('reads the members sorted like the team, then their clocks in one query', async () => {
    await get(nadia, summaryPath());
    expect(findTeamMock).toHaveBeenCalledWith({
      where: { id: TEAM },
      select: {
        members: {
          select: { user: { select: { id: true, firstName: true, lastName: true, createdAt: true } } },
          orderBy: [{ user: { lastName: 'asc' } }, { user: { firstName: 'asc' } }, { userId: 'asc' }],
        },
      },
    });
    expect(findManyMock).toHaveBeenCalledTimes(1);
    expect(findManyMock).toHaveBeenCalledWith({
      where: {
        userId: { in: [CAMILLE, BRUNO] },
        // Paris is UTC+2 on 1 October and UTC+1 on 31 October
        clockIn: { gte: new Date('2026-09-30T22:00:00Z'), lt: new Date('2026-10-31T23:00:00Z') },
      },
      select: { userId: true, clockIn: true, clockOut: true, correctedById: true, breakMinutes: true, breakSkipped: true },
      orderBy: { clockIn: 'asc' },
    });
  });

  it('answers null averages for members without any worked day', async () => {
    const res = await get(nadia, summaryPath());
    expect(res.body).toMatchObject({ averageDailyMinutes: null, averageWeeklyMinutes: null });
    expect(res.body.members[0]).toMatchObject({ averageDailyMinutes: null, averageWeeklyMinutes: null });
  });

  it('answers nulls when no week is complete', async () => {
    const res = await get(nadia, summaryPath(TEAM, 'from=2026-10-05&to=2026-10-09'));
    expect(res.body).toMatchObject({ averageDailyMinutes: null, averageWeeklyMinutes: null });
  });

  it('answers an empty team without reading clocks', async () => {
    findTeamMock.mockResolvedValue({ managerId: NADIA, members: [] });
    const res = await get(nadia, summaryPath());
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ averageDailyMinutes: null, averageWeeklyMinutes: null, members: [] });
    expect(findManyMock).not.toHaveBeenCalled();
  });
});

describe('GET /teams/:id/summary: rate limiting', () => {
  it('answers 429 RATE_LIMITED past the limit for the same user', async () => {
    for (let i = 0; i < USER_LIMIT_PER_MINUTE; i++) {
      expect((await get(nadia, summaryPath())).status).toBe(200);
    }
    const res = await get(nadia, summaryPath());
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
    // Another user keeps their own quota
    expect((await get(admin, summaryPath())).status).toBe(200);
  });
});
