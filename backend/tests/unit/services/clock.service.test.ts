import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest';
import { Prisma } from '@prisma/client';
import prisma from '../../../src/lib/prisma';
import AppError from '../../../src/errors/AppError';
import {
  authorizeClockRead,
  clockInRange,
  correctClock,
  createClock,
  getClockSummary,
  listSessions,
  toggleClock,
  toSessionDto,
} from '../../../src/services/clock.service';

// No database: the transaction runs its callback on the same mocked client
vi.mock('../../../src/lib/prisma', () => {
  const client = {
    clock: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      updateMany: vi.fn(),
      update: vi.fn(),
      create: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
    },
    user: { findUnique: vi.fn() },
    team: { aggregate: vi.fn().mockResolvedValue({ _min: { breakMinutes: null } }) },
    leave: { findMany: vi.fn().mockResolvedValue([]) },
    teamMember: { findFirst: vi.fn() },
    $transaction: vi.fn(),
    $queryRaw: vi.fn(),
  };
  client.$transaction.mockImplementation((fn: (tx: typeof client) => unknown) => fn(client));
  return { default: client };
});

const findFirstMock = prisma.clock.findFirst as unknown as Mock;
const breakMock = prisma.team.aggregate as unknown as Mock;
const updateManyMock = prisma.clock.updateMany as unknown as Mock;
const createMock = prisma.clock.create as unknown as Mock;
const findManyMock = prisma.clock.findMany as unknown as Mock;
const countMock = prisma.clock.count as unknown as Mock;
const findUserMock = prisma.user.findUnique as unknown as Mock;
const findMembershipMock = prisma.teamMember.findFirst as unknown as Mock;
const findClockMock = prisma.clock.findUnique as unknown as Mock;
const updateMock = prisma.clock.update as unknown as Mock;
const queryRawMock = prisma.$queryRaw as unknown as Mock;

const NOW = new Date('2026-10-07T16:00:00Z');
const USER_ID = 'user-id';

const clock = (clockIn: string, clockOut: string | null = null) => ({
  id: 'clock-id',
  userId: USER_ID,
  clockIn: new Date(clockIn),
  clockOut: clockOut ? new Date(clockOut) : null,
  correctedById: null,
  correctionReason: null,
  breakMinutes: 0,
  breakSkipped: false,
  createdAt: new Date(clockIn),
  updatedAt: new Date(clockIn),
});

const uniqueViolation = () =>
  new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: 'test' });

beforeEach(() => {
  vi.clearAllMocks();
  updateManyMock.mockResolvedValue({ count: 1 });
  createMock.mockImplementation(({ data }) => Promise.resolve({ ...clock(data.clockIn.toISOString()), id: 'new-id' }));
});

describe('toggleClock', () => {
  beforeEach(() => {
    queryRawMock.mockResolvedValue([{ deleted_at: null }]);
    countMock.mockResolvedValue(0);
  });

  it('records the break answer when clocking out', async () => {
    findFirstMock.mockResolvedValue(clock('2026-10-07T07:00:00Z'));
    const { session } = await toggleClock(USER_ID, NOW, 14, false);
    expect(updateManyMock.mock.calls[0][0].data).toEqual({ clockOut: NOW, breakSkipped: true });
    expect(session.breakSkipped).toBe(true);
  });

  it('ignores a no about a day of 6 h or less', async () => {
    findFirstMock.mockResolvedValue(clock('2026-10-07T11:00:00Z'));
    await toggleClock(USER_ID, NOW, 14, false);
    expect(updateManyMock.mock.calls[0][0].data).toEqual({ clockOut: NOW, breakSkipped: false });
  });

  it.each([
    ['no open session', null],
    ['a session that became an anomaly', '2026-10-06T07:00:00Z'],
  ])('answers 409 to a break answer with %s, without clocking in', async (_label, clockIn) => {
    findFirstMock.mockResolvedValue(clockIn ? clock(clockIn) : null);
    await expect(toggleClock(USER_ID, NOW, 14, true)).rejects.toMatchObject({ status: 409, code: 'CONFLICT' });
    expect(updateManyMock).not.toHaveBeenCalled();
    expect(createMock).not.toHaveBeenCalled();
  });

  it('keeps the break when the answer is yes or missing', async () => {
    for (const answer of [true, undefined]) {
      updateManyMock.mockClear();
      findFirstMock.mockResolvedValue(clock('2026-10-07T07:00:00Z'));
      await toggleClock(USER_ID, NOW, 14, answer);
      expect(updateManyMock.mock.calls[0][0].data).toEqual({ clockOut: NOW, breakSkipped: false });
    }
  });

  it("records the break of the caller's teams with the arrival", async () => {
    findFirstMock.mockResolvedValue(null);
    breakMock.mockResolvedValueOnce({ _min: { breakMinutes: 45 } });
    await toggleClock(USER_ID, NOW, 14);
    expect(breakMock.mock.calls[0][0].where).toEqual({ members: { some: { userId: USER_ID } } });
    expect(createMock).toHaveBeenCalledWith({ data: { userId: USER_ID, clockIn: NOW, breakMinutes: 45 } });
  });

  it('locks the account row (FOR SHARE) before looking for the open session', async () => {
    findFirstMock.mockResolvedValue(null);

    await toggleClock(USER_ID, NOW, 14);

    expect(queryRawMock.mock.calls[0][0].join('')).toContain('FOR SHARE');
    expect(queryRawMock.mock.calls[0].slice(1)).toEqual([USER_ID]);
    expect(queryRawMock.mock.invocationCallOrder[0]).toBeLessThan(findFirstMock.mock.invocationCallOrder[0]);
  });

  it.each([
    ['an anonymized account', [{ deleted_at: new Date('2026-10-07T15:00:00Z') }]],
    ['a missing account', []],
  ])('answers 401 to %s and writes nothing', async (_label, rows) => {
    queryRawMock.mockResolvedValue(rows);

    await expect(toggleClock(USER_ID, NOW, 14)).rejects.toMatchObject({ status: 401, code: 'UNAUTHENTICATED' });
    expect(createMock).not.toHaveBeenCalled();
    expect(updateManyMock).not.toHaveBeenCalled();
  });

  it('clocks in at server time without an open session', async () => {
    findFirstMock.mockResolvedValue(null);

    const result = await toggleClock(USER_ID, NOW, 14);

    expect(createMock).toHaveBeenCalledWith({ data: { userId: USER_ID, clockIn: NOW, breakMinutes: 0 } });
    expect(updateManyMock).not.toHaveBeenCalled();
    expect(result.action).toBe('clockIn');
    expect(result.session).toMatchObject({ id: 'new-id', clockIn: NOW, clockOut: null, workedMinutes: null, status: 'open' });
  });

  it('clocks out the open session at server time', async () => {
    findFirstMock.mockResolvedValue(clock('2026-10-07T07:00:00Z'));

    const result = await toggleClock(USER_ID, NOW, 14);

    expect(updateManyMock).toHaveBeenCalledWith({
      where: { id: 'clock-id', clockOut: null, clockIn: { lt: NOW } },
      data: { clockOut: NOW, breakSkipped: false },
    });
    expect(createMock).not.toHaveBeenCalled();
    expect(result.action).toBe('clockOut');
    expect(result.session).toMatchObject({ clockOut: NOW, workedMinutes: 540, status: 'closed' });
  });

  it('only looks for an open session of the caller', async () => {
    findFirstMock.mockResolvedValue(null);
    await toggleClock(USER_ID, NOW, 14);
    expect(findFirstMock).toHaveBeenCalledWith({ where: { userId: USER_ID, clockOut: null } });
  });

  it('closes a forgotten session and clocks in, so the employee is not blocked', async () => {
    // Open since yesterday morning: more than 14 h
    findFirstMock.mockResolvedValue(clock('2026-10-06T07:00:00Z'));

    const result = await toggleClock(USER_ID, NOW, 14);

    expect(updateManyMock).toHaveBeenCalledWith({
      where: { id: 'clock-id', clockOut: null, clockIn: { lt: NOW } },
      data: { clockOut: NOW, breakSkipped: false },
    });
    expect(createMock).toHaveBeenCalledWith({ data: { userId: USER_ID, clockIn: NOW, breakMinutes: 0 } });
    expect(result.action).toBe('clockIn');
    expect(result.session.status).toBe('open');
  });

  it('uses the given anomaly threshold', async () => {
    // Open for 9 h: anomaly with a threshold of 8 h
    findFirstMock.mockResolvedValue(clock('2026-10-07T07:00:00Z'));
    const result = await toggleClock(USER_ID, NOW, 8);
    expect(result.action).toBe('clockIn');
  });

  it('answers 409 when a concurrent request closed the session first', async () => {
    findFirstMock.mockResolvedValue(clock('2026-10-07T07:00:00Z'));
    updateManyMock.mockResolvedValue({ count: 0 });

    const error = await toggleClock(USER_ID, NOW, 14).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ status: 409, code: 'CONFLICT' });
    expect(createMock).not.toHaveBeenCalled();
  });

  it('answers 409 when a concurrent request opened a session first', async () => {
    findFirstMock.mockResolvedValue(null);
    createMock.mockRejectedValue(uniqueViolation());

    await expect(toggleClock(USER_ID, NOW, 14)).rejects.toMatchObject({ status: 409, code: 'CONFLICT' });
  });

  it('answers 409 when a later request closed a session after this now', async () => {
    findFirstMock.mockResolvedValue(null);
    countMock.mockResolvedValue(1);

    await expect(toggleClock(USER_ID, NOW, 14)).rejects.toMatchObject({ status: 409, code: 'CONFLICT' });
    expect(countMock).toHaveBeenCalledWith({ where: { userId: USER_ID, clockOut: { gt: NOW } } });
  });

  it('lets other database errors through', async () => {
    const dbDown = new Error('connection lost');
    findFirstMock.mockRejectedValue(dbDown);
    await expect(toggleClock(USER_ID, NOW, 14)).rejects.toBe(dbDown);
  });
});

describe('toSessionDto', () => {
  it('returns the session object of the contract, without internal fields', () => {
    const dto = toSessionDto(clock('2026-10-07T07:00:00Z', '2026-10-07T15:30:59Z'), NOW, 14);
    expect(dto).toEqual({
      id: 'clock-id',
      userId: USER_ID,
      clockIn: new Date('2026-10-07T07:00:00Z'),
      clockOut: new Date('2026-10-07T15:30:59Z'),
      workedMinutes: 510,
      breakMinutes: 0,
      breakSkipped: false,
      status: 'closed',
    });
  });

  it('has no worked minutes for an anomaly', () => {
    const dto = toSessionDto(clock('2026-10-05T07:00:00Z', '2026-10-06T07:00:00Z'), NOW, 14);
    expect(dto).toMatchObject({ status: 'anomaly', workedMinutes: null });
  });
});

describe('authorizeClockRead', () => {
  it('resolves "me" to the caller without any lookup', async () => {
    await expect(authorizeClockRead({ id: USER_ID, role: 'employee' }, 'me')).resolves.toBe(USER_ID);
    expect(findUserMock).not.toHaveBeenCalled();
  });

  it('refuses an employee on someone else before any lookup', async () => {
    await expect(authorizeClockRead({ id: 'other-id', role: 'employee' }, USER_ID)).rejects.toMatchObject({
      status: 403,
      code: 'FORBIDDEN',
    });
    expect(findUserMock).not.toHaveBeenCalled();
  });

  it('answers 404 before 403 for an unknown user', async () => {
    findUserMock.mockResolvedValue(null);
    await expect(authorizeClockRead({ id: 'manager-id', role: 'manager' }, USER_ID)).rejects.toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
    });
    expect(findMembershipMock).not.toHaveBeenCalled();
  });

  it('lets the manager of the employee through, and no other manager', async () => {
    findUserMock.mockResolvedValue({ id: USER_ID });
    findMembershipMock.mockResolvedValueOnce({ teamId: 'team-id' }).mockResolvedValueOnce(null);

    await expect(authorizeClockRead({ id: 'manager-id', role: 'manager' }, USER_ID)).resolves.toBe(USER_ID);
    await expect(authorizeClockRead({ id: 'other-manager', role: 'manager' }, USER_ID)).rejects.toMatchObject({
      status: 403,
    });
  });

  it('lets the admin read any existing user', async () => {
    findUserMock.mockResolvedValue({ id: USER_ID });
    await expect(authorizeClockRead({ id: 'admin-id', role: 'admin' }, USER_ID)).resolves.toBe(USER_ID);
  });
});

describe('clockInRange', () => {
  it('has no filter without from nor to', () => {
    expect(clockInRange(undefined, undefined, 'Europe/Paris')).toBeUndefined();
  });

  it('turns local days into UTC bounds, to inclusive', () => {
    expect(clockInRange('2026-10-05', '2026-10-05', 'Europe/Paris')).toEqual({
      gte: new Date('2026-10-04T22:00:00Z'),
      lt: new Date('2026-10-05T22:00:00Z'),
    });
  });

  it('follows the DST change: the last Sunday of October lasts 25 h in Paris', () => {
    const range = clockInRange('2026-10-25', '2026-10-25', 'Europe/Paris');
    expect(range).toEqual({ gte: new Date('2026-10-24T22:00:00Z'), lt: new Date('2026-10-25T23:00:00Z') });
  });

  it('accepts a single bound', () => {
    expect(clockInRange('2026-12-01', undefined, 'Europe/Paris')).toEqual({ gte: new Date('2026-11-30T23:00:00Z') });
    expect(clockInRange(undefined, '2026-12-01', 'UTC')).toEqual({ lt: new Date('2026-12-02T00:00:00Z') });
  });
});

describe('listSessions', () => {
  const options = { now: NOW, anomalyThresholdHours: 14, timezone: 'Europe/Paris' };

  it('paginates in the database without a status filter', async () => {
    findManyMock.mockResolvedValue([clock('2026-10-07T07:00:00Z', '2026-10-07T12:00:00Z')]);
    countMock.mockResolvedValue(21);

    const result = await listSessions(USER_ID, { page: 2, limit: 20 }, options);

    expect(findManyMock).toHaveBeenCalledWith({
      where: { userId: USER_ID, clockIn: undefined },
      orderBy: [{ clockIn: 'desc' }, { id: 'desc' }],
      skip: 20,
      take: 20,
    });
    expect(result.meta).toEqual({ page: 2, limit: 20, total: 21 });
    expect(result.data[0]).toMatchObject({ status: 'closed', workedMinutes: 300 });
  });

  it('does not load any session when the status matches none', async () => {
    queryRawMock.mockResolvedValueOnce([]).mockResolvedValueOnce([{ total: 0 }]);
    const result = await listSessions(USER_ID, { status: 'closed', page: 1, limit: 20 }, options);
    expect(result).toEqual({ data: [], meta: { page: 1, limit: 20, total: 0 } });
    expect(findManyMock).not.toHaveBeenCalled();
  });
});

describe('getClockSummary', () => {
  const options = { now: NOW, anomalyThresholdHours: 14, timezone: 'Europe/Paris' };

  it('summarizes the sessions of the local days and echoes the query', async () => {
    findManyMock.mockResolvedValue([
      clock('2026-10-05T07:00:00Z', '2026-10-05T15:00:00Z'),
      clock('2026-10-07T12:00:00Z'), // open, 240 min until NOW
    ]);

    const result = await getClockSummary(USER_ID, { from: '2026-10-05', to: '2026-10-11', groupBy: 'week' }, options);

    expect(findManyMock).toHaveBeenCalledWith({
      where: {
        userId: USER_ID,
        clockIn: { gte: new Date('2026-10-04T22:00:00Z'), lt: new Date('2026-10-11T22:00:00Z') },
      },
      select: { clockIn: true, clockOut: true, correctedById: true, breakMinutes: true, breakSkipped: true },
      orderBy: { clockIn: 'asc' },
    });
    expect(result).toMatchObject({
      userId: USER_ID,
      from: '2026-10-05',
      to: '2026-10-11',
      groupBy: 'week',
      totalMinutes: 720,
      periods: [{ period: '2026-W41', workedMinutes: 720, sessions: 2, status: 'open' }],
    });
  });

  it('counts a corrected long session', async () => {
    findManyMock.mockResolvedValue([
      { ...clock('2026-10-05T07:00:00Z', '2026-10-05T23:00:00Z'), correctedById: 'manager-id' },
    ]);
    const result = await getClockSummary(USER_ID, { from: '2026-10-05', to: '2026-10-05', groupBy: 'day' }, options);
    expect(result.totalMinutes).toBe(960);
  });
});

describe('correctClock', () => {
  const MANAGER = { id: 'manager-id', role: 'manager' as const };
  const ADMIN = { id: 'admin-id', role: 'admin' as const };
  const body = {
    clockIn: new Date('2026-10-06T07:00:00Z'),
    clockOut: new Date('2026-10-06T15:30:00Z'),
    reason: 'Oubli de pointage au départ',
  };

  beforeEach(() => {
    findClockMock.mockResolvedValue({ userId: USER_ID, user: { deletedAt: null } });
    findMembershipMock.mockResolvedValue({ teamId: 'team-id' });
    findFirstMock.mockResolvedValue(null);
    queryRawMock.mockResolvedValue([{ id: USER_ID }]);
    updateMock.mockImplementation(({ data }) =>
      Promise.resolve({ ...clock('2026-10-06T07:00:00Z'), ...data })
    );
  });

  it('stores the new times, the author and the reason, and returns the session', async () => {
    const session = await correctClock(MANAGER, 'clock-id', body, NOW, 14);

    expect(updateMock).toHaveBeenCalledWith({
      where: { id: 'clock-id' },
      data: {
        clockIn: body.clockIn,
        clockOut: body.clockOut,
        correctedById: 'manager-id',
        correctionReason: body.reason,
      },
    });
    expect(session).toEqual({
      id: 'clock-id',
      userId: USER_ID,
      clockIn: body.clockIn,
      clockOut: body.clockOut,
      workedMinutes: 510,
      breakMinutes: 0,
      breakSkipped: false,
      status: 'closed',
    });
  });

  it('answers 404 for an unknown session, before any scope check', async () => {
    findClockMock.mockResolvedValue(null);

    await expect(correctClock(MANAGER, 'clock-id', body, NOW, 14)).rejects.toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
    });
    expect(findMembershipMock).not.toHaveBeenCalled();
    expect(updateMock).not.toHaveBeenCalled();
  });

  it('answers 403 to a manager outside the teams of the employee', async () => {
    findMembershipMock.mockResolvedValue(null);

    await expect(correctClock(MANAGER, 'clock-id', body, NOW, 14)).rejects.toMatchObject({
      status: 403,
      code: 'FORBIDDEN',
    });
    expect(findMembershipMock).toHaveBeenCalledWith({
      where: { userId: USER_ID, team: { managerId: 'manager-id' } },
      select: { teamId: true },
    });
    expect(updateMock).not.toHaveBeenCalled();
  });

  it('lets a manager correct their own session, without a team lookup', async () => {
    findClockMock.mockResolvedValue({ userId: 'manager-id', user: { deletedAt: null } });
    findMembershipMock.mockResolvedValue(null);

    await correctClock(MANAGER, 'clock-id', body, NOW, 14);

    expect(findMembershipMock).not.toHaveBeenCalled();
    expect(updateMock).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ correctedById: 'manager-id' }) })
    );
  });

  it('answers 403 to an employee, as a second line behind requireRole', async () => {
    await expect(
      correctClock({ id: 'other-id', role: 'employee' }, 'clock-id', body, NOW, 14)
    ).rejects.toMatchObject({ status: 403 });
    expect(updateMock).not.toHaveBeenCalled();
  });

  it('lets the admin correct any session without a team lookup', async () => {
    const session = await correctClock(ADMIN, 'clock-id', body, NOW, 14);

    expect(findMembershipMock).not.toHaveBeenCalled();
    expect(updateMock).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ correctedById: 'admin-id' }) })
    );
    expect(session.status).toBe('closed');
  });

  it('refuses a clockOut in the future with a 400 on clockOut', async () => {
    const error = await correctClock(
      MANAGER,
      'clock-id',
      { ...body, clockIn: new Date('2026-10-07T08:00:00Z'), clockOut: new Date('2026-10-07T16:00:01Z') },
      NOW,
      14
    ).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({
      status: 400,
      code: 'VALIDATION_ERROR',
      details: [{ field: 'clockOut', issue: 'too_big' }],
    });
    expect(updateMock).not.toHaveBeenCalled();
  });

  it('accepts a clockOut equal to now', async () => {
    await correctClock(MANAGER, 'clock-id', { ...body, clockIn: new Date('2026-10-07T08:00:00Z'), clockOut: NOW }, NOW, 14);
    expect(updateMock).toHaveBeenCalled();
  });

  it('locks the employee, then looks for another session overlapping [clockIn, clockOut)', async () => {
    await correctClock(MANAGER, 'clock-id', body, NOW, 14);

    expect(queryRawMock).toHaveBeenCalledTimes(1);
    // Tagged template: the user id is a bound parameter, not concatenated SQL
    expect(queryRawMock.mock.calls[0].slice(1)).toEqual([USER_ID]);
    expect(queryRawMock.mock.calls[0][0].join('?')).toMatch(/deleted_at IS NULL FOR NO KEY UPDATE/);
    expect(findFirstMock).toHaveBeenCalledWith({
      where: {
        userId: USER_ID,
        id: { not: 'clock-id' },
        clockIn: { lt: body.clockOut },
        OR: [{ clockOut: null }, { clockOut: { gt: body.clockIn } }],
      },
      select: { id: true },
    });
    expect(queryRawMock.mock.invocationCallOrder[0]).toBeLessThan(findFirstMock.mock.invocationCallOrder[0]);
  });

  it('answers 404 to their former manager when the owner is anonymized, before any scope check', async () => {
    findClockMock.mockResolvedValue({ userId: USER_ID, user: { deletedAt: new Date('2026-10-07T10:00:00Z') } });
    // Anonymization removed the employee from the manager's team
    findMembershipMock.mockResolvedValue(null);

    await expect(correctClock(MANAGER, 'clock-id', body, NOW, 14)).rejects.toMatchObject({
      status: 404,
      message: 'Utilisateur introuvable',
    });
    expect(findMembershipMock).not.toHaveBeenCalled();
    expect(updateMock).not.toHaveBeenCalled();
  });

  it('answers 404 when the owner is anonymized between the lookup and the lock', async () => {
    queryRawMock.mockResolvedValue([]);

    await expect(correctClock(ADMIN, 'clock-id', body, NOW, 14)).rejects.toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
    });
    expect(findFirstMock).not.toHaveBeenCalled();
    expect(updateMock).not.toHaveBeenCalled();
  });

  it('answers 409 when the corrected session would overlap another one', async () => {
    findFirstMock.mockResolvedValue({ id: 'other-clock' });

    await expect(correctClock(MANAGER, 'clock-id', body, NOW, 14)).rejects.toMatchObject({
      status: 409,
      code: 'CONFLICT',
    });
    expect(updateMock).not.toHaveBeenCalled();
  });

  it('takes a forgotten session out of the anomaly state, even beyond the threshold', async () => {
    // Closed by the next clock-in after 24 h, corrected to 15 h of work
    const long = { ...body, clockOut: new Date('2026-10-06T22:00:00Z') };

    const session = await correctClock(MANAGER, 'clock-id', long, NOW, 14);

    expect(session).toMatchObject({ status: 'closed', workedMinutes: 900 });
  });
});

describe('createClock', () => {
  const MANAGER = { id: 'manager-id', role: 'manager' as const };
  const ADMIN = { id: 'admin-id', role: 'admin' as const };
  const body = {
    clockIn: new Date('2026-10-06T07:00:00Z'),
    clockOut: new Date('2026-10-06T15:30:00Z'),
    reason: 'Badge oublié toute la journée',
  };

  beforeEach(() => {
    findUserMock.mockResolvedValue({ role: 'employee', deletedAt: null });
    findMembershipMock.mockResolvedValue({ teamId: 'team-id' });
    findFirstMock.mockResolvedValue(null);
    queryRawMock.mockResolvedValue([{ id: USER_ID }]);
    breakMock.mockResolvedValue({ _min: { breakMinutes: null } });
    createMock.mockImplementation(({ data }) =>
      Promise.resolve({ ...clock('2026-10-06T07:00:00Z'), id: 'new-id', ...data })
    );
  });

  it('creates a closed session traced like a correction, and returns it', async () => {
    const session = await createClock(MANAGER, USER_ID, body, NOW, 14);

    expect(createMock).toHaveBeenCalledWith({
      data: {
        userId: USER_ID,
        clockIn: body.clockIn,
        clockOut: body.clockOut,
        correctedById: 'manager-id',
        correctionReason: body.reason,
        breakMinutes: 0,
        breakSkipped: false,
      },
    });
    expect(session).toEqual({
      id: 'new-id',
      userId: USER_ID,
      clockIn: body.clockIn,
      clockOut: body.clockOut,
      workedMinutes: 510,
      breakMinutes: 0,
      breakSkipped: false,
      status: 'closed',
    });
  });

  it("records the shortest break of the employee's teams and the break answer", async () => {
    breakMock.mockResolvedValue({ _min: { breakMinutes: 45 } });

    await createClock(MANAGER, USER_ID, { ...body, breakTaken: false }, NOW, 14);

    expect(breakMock).toHaveBeenCalledWith({
      where: { members: { some: { userId: USER_ID } } },
      _min: { breakMinutes: true },
    });
    expect(createMock.mock.calls[0][0].data).toMatchObject({ breakMinutes: 45, breakSkipped: true });
  });

  it.each([
    ['unknown', null],
    ['anonymized', { role: 'employee', deletedAt: new Date('2026-10-01T00:00:00Z') }],
  ])('answers 404 for an %s user, before any scope check', async (_case, user) => {
    findUserMock.mockResolvedValue(user);

    await expect(createClock(MANAGER, USER_ID, body, NOW, 14)).rejects.toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
    });
    expect(findMembershipMock).not.toHaveBeenCalled();
    expect(createMock).not.toHaveBeenCalled();
  });

  it('answers 404 when the user is anonymized between the check and the lock', async () => {
    queryRawMock.mockResolvedValue([]);

    await expect(createClock(MANAGER, USER_ID, body, NOW, 14)).rejects.toMatchObject({ status: 404 });
    expect(createMock).not.toHaveBeenCalled();
  });

  it('answers 403 to a manager outside the teams of the employee', async () => {
    findMembershipMock.mockResolvedValue(null);

    await expect(createClock(MANAGER, USER_ID, body, NOW, 14)).rejects.toMatchObject({
      status: 403,
      code: 'FORBIDDEN',
    });
    expect(createMock).not.toHaveBeenCalled();
  });

  it('answers 403 to an employee, as a second line behind requireRole', async () => {
    await expect(
      createClock({ id: 'other-id', role: 'employee' }, USER_ID, body, NOW, 14)
    ).rejects.toMatchObject({ status: 403 });
    expect(createMock).not.toHaveBeenCalled();
  });

  it('lets a manager add a day of their own through "me", without a team lookup', async () => {
    findUserMock.mockResolvedValue({ role: 'manager', deletedAt: null });

    const session = await createClock(MANAGER, 'me', body, NOW, 14);

    expect(findUserMock).toHaveBeenCalledWith({
      where: { id: 'manager-id' },
      select: { role: true, deletedAt: true },
    });
    expect(findMembershipMock).not.toHaveBeenCalled();
    expect(session.userId).toBe('manager-id');
  });

  it('lets the admin add a day to anyone but an admin, who never clocks', async () => {
    await createClock(ADMIN, USER_ID, body, NOW, 14);
    expect(createMock.mock.calls[0][0].data.correctedById).toBe('admin-id');

    findUserMock.mockResolvedValue({ role: 'admin', deletedAt: null });
    await expect(createClock(ADMIN, 'me', body, NOW, 14)).rejects.toMatchObject({ status: 403 });
    expect(createMock).toHaveBeenCalledTimes(1);
  });

  it('refuses a clockOut in the future with a 400 on clockOut', async () => {
    const future = { ...body, clockIn: new Date('2026-10-07T08:00:00Z'), clockOut: new Date('2026-10-07T16:00:01Z') };

    await expect(createClock(MANAGER, USER_ID, future, NOW, 14)).rejects.toMatchObject({
      status: 400,
      details: [{ field: 'clockOut', issue: 'too_big' }],
    });
    expect(createMock).not.toHaveBeenCalled();
  });

  it('locks the employee, then looks for any session overlapping [clockIn, clockOut)', async () => {
    await createClock(MANAGER, USER_ID, body, NOW, 14);

    expect(queryRawMock.mock.calls[0].slice(1)).toEqual([USER_ID]);
    expect(queryRawMock.mock.calls[0][0].join('')).toContain('FOR NO KEY UPDATE');
    expect(findFirstMock).toHaveBeenCalledWith({
      where: {
        userId: USER_ID,
        id: { not: undefined },
        clockIn: { lt: body.clockOut },
        OR: [{ clockOut: null }, { clockOut: { gt: body.clockIn } }],
      },
      select: { id: true },
    });
    expect(queryRawMock.mock.invocationCallOrder[0]).toBeLessThan(findFirstMock.mock.invocationCallOrder[0]);
  });

  it('answers 409 when the new session would overlap another one', async () => {
    findFirstMock.mockResolvedValue({ id: 'other-clock' });

    await expect(createClock(MANAGER, USER_ID, body, NOW, 14)).rejects.toMatchObject({
      status: 409,
      code: 'CONFLICT',
    });
    expect(createMock).not.toHaveBeenCalled();
  });
});
