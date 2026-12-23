import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach, type Mock } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { UserRole } from '@prisma/client';
import app from '../../../src/app';
import prisma from '../../../src/lib/prisma';
import { ACCESS_TOKEN_COOKIE, signAccessToken } from '../../../src/lib/jwt';
import { apiLimiter, userLimiter } from '../../../src/middlewares/rateLimit';

// The rules that need real rows (overlap, scope, KPIs) are in tests/db
vi.mock('../../../src/lib/prisma', () => {
  const client = {
    user: { findUnique: vi.fn() },
    teamMember: { findFirst: vi.fn() },
    leave: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    $queryRaw: vi.fn(),
    $transaction: vi.fn(),
  };
  client.$transaction.mockImplementation((run: (tx: unknown) => unknown) => run(client));
  return { default: client };
});

const leaveMock = prisma.leave as unknown as Record<string, Mock>;
const membershipMock = prisma.teamMember.findFirst as unknown as Mock;
const lockMock = prisma.$queryRaw as unknown as Mock;

const NOW = new Date('2026-12-21T12:00:00Z');
const LEAVE = 'c0ffee00-0000-4000-8000-000000000001';
const NADIA = '33333333-3333-4333-8333-333333333333';
const ADMIN = '44444444-4444-4444-8444-444444444444';
const CAMILLE = '11111111-1111-4111-8111-111111111111';
const BRUNO = '22222222-2222-4222-8222-222222222222';

type Caller = { id: string; role: UserRole } | null;
const nadia: Caller = { id: NADIA, role: 'manager' };
const admin: Caller = { id: ADMIN, role: 'admin' };
const camille: Caller = { id: CAMILLE, role: 'employee' };
const bruno: Caller = { id: BRUNO, role: 'employee' };

const row = (overrides = {}) => ({
  id: LEAVE,
  userId: CAMILLE,
  startDate: new Date('2026-12-28T00:00:00Z'),
  endDate: new Date('2026-12-31T00:00:00Z'),
  status: 'pending',
  approvedById: null,
  createdAt: NOW,
  updatedAt: NOW,
  ...overrides,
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
  await Promise.all([NADIA, ADMIN, CAMILLE, BRUNO].map(id => userLimiter.resetKey(`user:${id}`)));
  await apiLimiter.resetKey('127.0.0.1');
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  vi.stubEnv('JWT_SECRET', 'test-secret-that-is-at-least-32-characters');
  vi.stubEnv('APP_TIMEZONE', 'Europe/Paris');
  lockMock.mockResolvedValue([{ id: CAMILLE }]);
  membershipMock.mockResolvedValue({ teamId: 'team' });
  leaveMock.findUnique.mockResolvedValue(row());
  leaveMock.findFirst.mockResolvedValue(null);
  leaveMock.findMany.mockResolvedValue([]);
  leaveMock.count.mockResolvedValue(0);
  leaveMock.create.mockImplementation(async ({ data }) => row(data));
  leaveMock.update.mockImplementation(async ({ data }) => row(data));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const call = async (caller: Caller, method: string, path: string, body?: unknown) => {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (caller) headers.cookie = `${ACCESS_TOKEN_COOKIE}=${signAccessToken(caller)}`;
  const res = await fetch(`${baseUrl}/api/v1${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};

const BODY = { startDate: '2026-12-28', endDate: '2026-12-31' };

describe('POST /leaves', () => {
  it('creates a pending leave for the caller and answers plain days', async () => {
    const res = await call(camille, 'POST', '/leaves', { ...BODY, userId: BRUNO, status: 'approved' });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      id: LEAVE,
      userId: CAMILLE,
      startDate: '2026-12-28',
      endDate: '2026-12-31',
      status: 'pending',
      approvedBy: null,
      createdAt: NOW.toISOString(),
    });
    expect(leaveMock.create.mock.calls[0][0].data).not.toHaveProperty('status');
  });

  it('answers 401 without session, or for an account anonymized since', async () => {
    expect((await call(null, 'POST', '/leaves', BODY)).status).toBe(401);
    lockMock.mockResolvedValue([]);
    expect((await call(camille, 'POST', '/leaves', BODY)).status).toBe(401);
    expect(leaveMock.create).not.toHaveBeenCalled();
  });

  it('answers 403 to the admin', async () => {
    expect((await call(admin, 'POST', '/leaves', BODY)).status).toBe(403);
  });

  it('answers 400 when the end is before the start', async () => {
    const res = await call(camille, 'POST', '/leaves', { startDate: '2026-12-28', endDate: '2026-12-27' });
    expect(res.status).toBe(400);
    expect(res.body.error.details[0].field).toBe('endDate');
  });

  it('answers 409 on an overlap', async () => {
    leaveMock.findFirst.mockResolvedValue({ id: 'other' });
    expect((await call(camille, 'POST', '/leaves', BODY)).status).toBe(409);
  });
});

describe('GET /leaves and GET /users/:id/leaves', () => {
  it('refuses the managed list to an employee', async () => {
    expect((await call(camille, 'GET', '/leaves')).status).toBe(403);
    expect((await call(nadia, 'GET', '/leaves?status=pending')).status).toBe(200);
  });

  it("lets an employee read their own leaves, not a colleague's", async () => {
    expect((await call(camille, 'GET', '/users/me/leaves')).status).toBe(200);
    expect((await call(bruno, 'GET', `/users/${CAMILLE}/leaves`)).status).toBe(403);
  });
});

describe('PUT /leaves/:id', () => {
  const decide = (caller: Caller, status = 'approved') => call(caller, 'PUT', `/leaves/${LEAVE}`, { status });

  it.each([
    ['the manager', nadia, NADIA],
    ['the admin', admin, ADMIN],
  ])('records the decision of %s', async (_label, caller, id) => {
    const res = await decide(caller);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'approved', approvedBy: id });
  });

  it('answers 403 to an employee and to the manager of another team', async () => {
    expect((await decide(camille)).status).toBe(403);
    membershipMock.mockResolvedValue(null);
    expect((await decide(nadia)).status).toBe(403);
    expect(leaveMock.update).not.toHaveBeenCalled();
  });

  it('lets a manager approve their own leave, even outside any team, but not an employee', async () => {
    membershipMock.mockResolvedValue(null);
    leaveMock.findUnique.mockResolvedValue(row({ userId: NADIA }));
    expect((await decide(nadia)).body).toMatchObject({ status: 'approved', approvedBy: NADIA });

    leaveMock.findUnique.mockResolvedValue(row({ userId: CAMILLE }));
    expect((await decide(camille)).status).toBe(403);
  });

  it('answers 404 for an unknown leave, or one cancelled meanwhile', async () => {
    leaveMock.findUnique.mockResolvedValue(null);
    expect((await decide(nadia)).status).toBe(404);
    leaveMock.findUnique.mockResolvedValueOnce(row()).mockResolvedValueOnce(null);
    expect((await decide(nadia)).status).toBe(404);
  });

  it('answers 400 for another status', async () => {
    expect((await decide(nadia, 'pending')).status).toBe(400);
  });
});

describe('DELETE /leaves/:id', () => {
  const cancel = (caller: Caller) => call(caller, 'DELETE', `/leaves/${LEAVE}`);

  it('cancels a pending leave, even a past one', async () => {
    leaveMock.findUnique.mockResolvedValue(row({ startDate: new Date('2026-12-01T00:00:00Z') }));
    expect((await cancel(camille)).status).toBe(204);
    expect(leaveMock.delete).toHaveBeenCalledWith({ where: { id: LEAVE } });
  });

  it('cancels an approved leave until the day before', async () => {
    leaveMock.findUnique.mockResolvedValue(
      row({ status: 'approved', startDate: new Date('2026-12-22T00:00:00Z') })
    );
    expect((await cancel(camille)).status).toBe(204);
  });

  it.each([
    ['an approved leave starting today', { status: 'approved', startDate: new Date('2026-12-21T00:00:00Z') }],
    ['a rejected leave', { status: 'rejected' }],
  ])('answers 409 for %s', async (_label, overrides) => {
    leaveMock.findUnique.mockResolvedValue(row(overrides));
    expect((await cancel(camille)).status).toBe(409);
    expect(leaveMock.delete).not.toHaveBeenCalled();
  });

  it('is reserved to the owner', async () => {
    expect((await cancel(bruno)).status).toBe(403);
    expect((await cancel(nadia)).status).toBe(403);
  });
});
