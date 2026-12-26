import { describe, it, expect, beforeEach } from 'vitest';
import prisma from '../../../src/lib/prisma';
import AppError from '../../../src/errors/AppError';
import { anonymizeUser } from '../../../src/services/user.service';
import { sessionStatus, type SessionStatus } from '../../../src/services/hours.service';
import {
  correctClock,
  createClock,
  getClockSummary,
  listSessions,
  toggleClock,
} from '../../../src/services/clock.service';

const THRESHOLD_HOURS = 14;
let userId: string;

beforeEach(async () => {
  const user = await prisma.user.create({
    data: { firstName: 'Jean', lastName: 'Dupont', email: 'jean.dupont@trinity.com' },
  });
  userId = user.id;
});

describe('toggleClock (PostgreSQL)', () => {
  it('refuses with 401 an anonymized account, whose access token can still be valid', async () => {
    await prisma.user.update({ where: { id: userId }, data: { deletedAt: new Date() } });

    await expect(toggleClock(userId, new Date('2026-10-07T08:00:00Z'), THRESHOLD_HOURS)).rejects.toMatchObject({
      status: 401,
      code: 'UNAUTHENTICATED',
    });
    expect(await prisma.clock.count({ where: { userId } })).toBe(0);
  });

  it('opens then closes a session', async () => {
    const opened = await toggleClock(userId, new Date('2026-10-07T08:00:00Z'), THRESHOLD_HOURS);
    const closed = await toggleClock(userId, new Date('2026-10-07T12:00:00Z'), THRESHOLD_HOURS);

    expect(opened.action).toBe('clockIn');
    expect(closed).toMatchObject({ action: 'clockOut', session: { workedMinutes: 240, status: 'closed' } });
    expect(await prisma.clock.count({ where: { userId, clockOut: null } })).toBe(0);
  });

  it('closes a forgotten session and opens a new one', async () => {
    await toggleClock(userId, new Date('2026-10-06T08:00:00Z'), THRESHOLD_HOURS);
    const next = await toggleClock(userId, new Date('2026-10-07T08:00:00Z'), THRESHOLD_HOURS);

    expect(next.action).toBe('clockIn');
    expect(await prisma.clock.count({ where: { userId } })).toBe(2);
    expect(await prisma.clock.count({ where: { userId, clockOut: null } })).toBe(1);
  });

  it('never leaves two open sessions under concurrent clock-ins', async () => {
    // A double click: two requests a millisecond apart
    const results = await Promise.allSettled([
      toggleClock(userId, new Date('2026-10-07T08:00:00.000Z'), THRESHOLD_HOURS),
      toggleClock(userId, new Date('2026-10-07T08:00:00.001Z'), THRESHOLD_HOURS),
    ]);

    // Either the second request saw the first session, or the unique index rejected it as a 409
    for (const result of results) {
      if (result.status === 'rejected') {
        expect(result.reason).toBeInstanceOf(AppError);
        expect(result.reason).toMatchObject({ status: 409, code: 'CONFLICT' });
      }
    }
    expect(await prisma.clock.count({ where: { userId, clockOut: null } })).toBeLessThanOrEqual(1);
  });

  it('refuses to close a session opened after its now', async () => {
    // Deterministic replay of the race: this request read now at 08:00:00.000, then a
    // concurrent one opened a session at 08:00:00.001 before its transaction started
    const later = await prisma.clock.create({
      data: { userId, clockIn: new Date('2026-10-07T08:00:00.001Z') },
    });

    await expect(
      toggleClock(userId, new Date('2026-10-07T08:00:00.000Z'), THRESHOLD_HOURS)
    ).rejects.toMatchObject({ status: 409, code: 'CONFLICT' });
    // Untouched: no clock-out before the clock-in (CHECK clocks_out_after_in)
    expect(await prisma.clock.findUniqueOrThrow({ where: { id: later.id } })).toMatchObject({
      clockOut: null,
    });
  });

  it('refuses to open a session that starts before the end of the previous one', async () => {
    // Deterministic replay of the race: this request read now at 08:00:00.000, then a
    // later one closed the open session at 08:00:00.002 before its transaction started
    await prisma.clock.create({
      data: {
        userId,
        clockIn: new Date('2026-10-07T07:00:00Z'),
        clockOut: new Date('2026-10-07T08:00:00.002Z'),
      },
    });

    await expect(
      toggleClock(userId, new Date('2026-10-07T08:00:00.000Z'), THRESHOLD_HOURS)
    ).rejects.toMatchObject({ status: 409, code: 'CONFLICT' });
    expect(await prisma.clock.count({ where: { userId } })).toBe(1);
  });
});

describe('listSessions (PostgreSQL)', () => {
  it('finds, counts and paginates the sessions of each status, most recent first', async () => {
    const add = (clockIn: string, clockOut: string | null, correctedById: string | null = null) =>
      prisma.clock.create({
        data: { userId, clockIn: new Date(clockIn), clockOut: clockOut && new Date(clockOut), correctedById },
      });
    const long = await add('2026-10-01T07:00:00Z', '2026-10-02T07:00:00Z');
    const corrected = await add('2026-10-02T08:00:00Z', '2026-10-03T07:00:00Z', userId);
    const day = await add('2026-10-04T07:00:00Z', '2026-10-04T15:00:00Z');
    const forgotten = await add('2026-10-05T07:00:00Z', null);
    const list = async (status: 'open' | 'closed' | 'anomaly', now: string, page = 1, limit = 20) => {
      const options = { now: new Date(now), anomalyThresholdHours: THRESHOLD_HOURS, timezone: 'Europe/Paris' };
      const { data, meta } = await listSessions(userId, { status, page, limit }, options);
      return [data.map(session => session.id), meta.total];
    };

    expect(await list('open', '2026-10-05T12:00:00Z')).toEqual([[forgotten.id], 1]);
    expect(await list('open', '2026-10-07T12:00:00Z')).toEqual([[], 0]);
    expect(await list('closed', '2026-10-07T12:00:00Z')).toEqual([[day.id, corrected.id], 2]);
    expect(await list('anomaly', '2026-10-07T12:00:00Z')).toEqual([[forgotten.id, long.id], 2]);
    expect(await list('anomaly', '2026-10-07T12:00:00Z', 2, 1)).toEqual([[long.id], 2]);
  });
});

describe('listSessions status (PostgreSQL)', () => {
  it('gives every session the same status as sessionStatus, at and around the threshold', async () => {
    const now = new Date('2026-10-07T12:00:00Z');
    const ago = (ms: number) => new Date(now.getTime() - ms);
    const threshold = THRESHOLD_HOURS * 3_600_000;
    for (const corrected of [false, true]) {
      for (const duration of [threshold - 1, threshold, threshold + 1]) {
        const correctedById = corrected ? userId : null;
        await prisma.clock.create({
          data: { userId, clockIn: ago(duration + 86_400_000), clockOut: ago(86_400_000), correctedById },
        });
        // One open session per user: each gets its own
        const { id } = await prisma.user.create({
          data: { firstName: 'A', lastName: 'B', email: `${corrected}-${duration}@trinity.com` },
        });
        await prisma.clock.create({ data: { userId: id, clockIn: ago(duration), correctedById } });
      }
    }
    const clocks = await prisma.clock.findMany();
    const users = [...new Set(clocks.map(clock => clock.userId))];
    const options = { now, anomalyThresholdHours: THRESHOLD_HOURS, timezone: 'Europe/Paris' };

    for (const status of ['open', 'closed', 'anomaly'] satisfies SessionStatus[]) {
      const expected = clocks.filter(clock => sessionStatus(clock, now, THRESHOLD_HOURS) === status);
      const { data, meta } = await listSessions(users, { status, page: 1, limit: 100 }, options);
      expect(data.map(session => session.id).sort()).toEqual(expected.map(clock => clock.id).sort());
      expect(meta.total).toBe(expected.length);
      expect(expected.length).toBeGreaterThan(0);
    }
  });

  it('applies the local days to the status filter', async () => {
    // 23:30 on the 4th and 00:30 on the 5th in Paris
    await prisma.clock.createMany({
      data: ['2026-10-04T21:30:00Z', '2026-10-04T22:30:00Z'].map(clockIn => ({
        userId,
        clockIn: new Date(clockIn),
        clockOut: new Date(Date.parse(clockIn) + 60_000),
      })),
    });
    const options = { now: new Date('2026-10-07T12:00:00Z'), anomalyThresholdHours: 14, timezone: 'Europe/Paris' };
    const day = { status: 'closed' as const, from: '2026-10-05', to: '2026-10-05', page: 1, limit: 20 };
    const { data } = await listSessions(userId, day, options);
    expect(data.map(session => session.clockIn.toISOString())).toEqual(['2026-10-04T22:30:00.000Z']);
  });
});

describe('clocks constraints', () => {
  it('rejects a clock-out before the clock-in', async () => {
    await expect(
      prisma.clock.create({
        data: { userId, clockIn: new Date('2026-10-07T12:00:00Z'), clockOut: new Date('2026-10-07T08:00:00Z') },
      })
    ).rejects.toThrow(/clocks_out_after_in/);
  });

  it('rejects a second open session for the same user', async () => {
    await prisma.clock.create({ data: { userId, clockIn: new Date('2026-10-07T08:00:00Z') } });

    await expect(
      prisma.clock.create({ data: { userId, clockIn: new Date('2026-10-07T09:00:00Z') } })
    ).rejects.toMatchObject({ code: 'P2002' });
  });
});

describe('correctClock (PostgreSQL)', () => {
  const NOW = new Date('2026-10-07T16:00:00Z');
  let manager: { id: string; role: 'manager' };
  let correction: { clockIn: Date; clockOut: Date; reason: string };

  beforeEach(async () => {
    const nadia = await prisma.user.create({
      data: { firstName: 'Nadia', lastName: 'Benali', email: 'nadia.benali@trinity.com', role: 'manager' },
    });
    await prisma.team.create({
      data: { name: 'Support N1', managerId: nadia.id, members: { create: { userId } } },
    });
    manager = { id: nadia.id, role: 'manager' };
    correction = {
      clockIn: new Date('2026-10-06T07:00:00Z'),
      clockOut: new Date('2026-10-06T22:00:00Z'),
      reason: 'Oubli de pointage au départ',
    };
  });

  // Forgotten clock-out: clocked in Monday 07:00, closed by the clock-in of Tuesday 08:00
  const forgottenSession = async () => {
    await toggleClock(userId, new Date('2026-10-06T07:00:00Z'), THRESHOLD_HOURS);
    await toggleClock(userId, new Date('2026-10-07T08:00:00Z'), THRESHOLD_HOURS);
    return prisma.clock.findFirstOrThrow({ where: { userId, clockIn: new Date('2026-10-06T07:00:00Z') } });
  };

  it('fixes a forgotten clock-out: stored, and counted in the summary even beyond 14 h', async () => {
    const forgotten = await forgottenSession();
    const summaryOf = () =>
      getClockSummary(
        userId,
        { from: '2026-10-06', to: '2026-10-06', groupBy: 'day' },
        { now: NOW, anomalyThresholdHours: THRESHOLD_HOURS, timezone: 'Europe/Paris' }
      );
    expect((await summaryOf()).totalMinutes).toBe(0);

    // 15 h of work: more than the threshold, but corrected by a manager
    const session = await correctClock(manager, forgotten.id, correction, NOW, THRESHOLD_HOURS);

    expect(session).toMatchObject({ id: forgotten.id, status: 'closed', workedMinutes: 900 });
    expect(await prisma.clock.findUniqueOrThrow({ where: { id: forgotten.id } })).toMatchObject({
      clockIn: correction.clockIn,
      clockOut: correction.clockOut,
      correctedById: manager.id,
      correctionReason: correction.reason,
    });
    expect((await summaryOf()).totalMinutes).toBe(900);
  });

  it('answers 409 and changes nothing when the correction overlaps the next session', async () => {
    const forgotten = await forgottenSession();

    // The open session started Tuesday 08:00
    await expect(
      correctClock(manager, forgotten.id, { ...correction, clockOut: new Date('2026-10-07T08:00:01Z') }, NOW, THRESHOLD_HOURS)
    ).rejects.toMatchObject({ status: 409, code: 'CONFLICT' });
    expect(await prisma.clock.findUniqueOrThrow({ where: { id: forgotten.id } })).toMatchObject({
      clockOut: new Date('2026-10-07T08:00:00Z'),
      correctedById: null,
    });
  });

  it('accepts a correction that ends exactly when the next session starts', async () => {
    const forgotten = await forgottenSession();

    const session = await correctClock(
      manager,
      forgotten.id,
      { ...correction, clockOut: new Date('2026-10-07T08:00:00Z') },
      NOW,
      THRESHOLD_HOURS
    );
    expect(session.status).toBe('closed');
  });

  it('closes an open session, after which the next POST /clocks clocks in', async () => {
    const open = await toggleClock(userId, new Date('2026-10-07T08:00:00Z'), THRESHOLD_HOURS);

    await correctClock(
      manager,
      open.session.id,
      { ...correction, clockIn: new Date('2026-10-07T08:00:00Z'), clockOut: new Date('2026-10-07T12:00:00Z') },
      NOW,
      THRESHOLD_HOURS
    );
    const next = await toggleClock(userId, NOW, THRESHOLD_HOURS);

    expect(next.action).toBe('clockIn');
    expect(await prisma.clock.count({ where: { userId, clockOut: null } })).toBe(1);
  });

  it('answers 404 for a session of an anonymized account, to the admin and the former manager', async () => {
    const forgotten = await forgottenSession();
    const admin = { id: manager.id, role: 'admin' as const };
    // The real anonymization: it also removes the employee from the manager's team
    await anonymizeUser(admin, userId);

    for (const caller of [admin, manager]) {
      await expect(correctClock(caller, forgotten.id, correction, NOW, THRESHOLD_HOURS)).rejects.toMatchObject({
        status: 404,
        message: 'Utilisateur introuvable',
      });
    }
    expect(await prisma.clock.findUniqueOrThrow({ where: { id: forgotten.id } })).toMatchObject({
      clockOut: forgotten.clockOut,
      correctedById: null,
    });
  });

  it('never lets two concurrent corrections overlap each other', async () => {
    // Two closed sessions of Monday, each corrected to cover the whole afternoon at the same time
    const morning = await prisma.clock.create({
      data: { userId, clockIn: new Date('2026-10-05T08:00:00Z'), clockOut: new Date('2026-10-05T12:00:00Z') },
    });
    const evening = await prisma.clock.create({
      data: { userId, clockIn: new Date('2026-10-05T18:00:00Z'), clockOut: new Date('2026-10-05T20:00:00Z') },
    });
    const afternoon = {
      clockIn: new Date('2026-10-05T13:00:00Z'),
      clockOut: new Date('2026-10-05T17:00:00Z'),
      reason: 'Après-midi oublié',
    };

    const results = await Promise.allSettled([
      correctClock(manager, morning.id, afternoon, NOW, THRESHOLD_HOURS),
      correctClock(manager, evening.id, afternoon, NOW, THRESHOLD_HOURS),
    ]);

    // The lock on the employee serializes them: the second one sees the first and answers 409
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find(r => r.status === 'rejected');
    expect(rejected?.status === 'rejected' && rejected.reason).toMatchObject({ status: 409, code: 'CONFLICT' });
  });
});

describe('automatic break (PostgreSQL)', () => {
  const createManager = () =>
    prisma.user.create({
      data: { firstName: 'Nadia', lastName: 'Benali', email: 'nadia@trinity.com', role: 'manager' },
    });
  const createTeam = (name: string, managerId: string, breakMinutes: number | null) =>
    prisma.team.create({ data: { name, managerId, breakMinutes, members: { create: { userId } } } });
  const workDay = async (day: string) => {
    await toggleClock(userId, new Date(`${day}T07:00:00Z`), THRESHOLD_HOURS);
    await toggleClock(userId, new Date(`${day}T15:00:00Z`), THRESHOLD_HOURS);
  };

  it('uses the shortest break of the teams, and never changes a past day', async () => {
    const manager = await createManager();
    await workDay('2026-10-05'); // no team yet
    const support = await createTeam('Support', manager.id, 60);
    await createTeam('Achats', manager.id, 120);
    await createTeam('Ventes', manager.id, null);
    await workDay('2026-10-06');

    await prisma.team.update({ where: { id: support.id }, data: { breakMinutes: 90 } });
    await workDay('2026-10-07');
    await prisma.teamMember.deleteMany({ where: { userId } });
    await workDay('2026-10-08');

    const { periods } = await getClockSummary(
      userId,
      { from: '2026-10-05', to: '2026-10-11', groupBy: 'day' },
      { now: new Date('2026-10-12T08:00:00Z'), anomalyThresholdHours: THRESHOLD_HOURS, timezone: 'Europe/Paris' }
    );
    expect(periods.map(p => [p.workedMinutes, p.autoBreakMinutes])).toEqual([
      [480, 0],
      [420, 60],
      [390, 90],
      [480, 0],
    ]);
  });

  it('refuses an out of range break in the database', async () => {
    const manager = await createManager();
    await expect(createTeam('Support', manager.id, 0)).rejects.toThrow(/teams_break_minutes_range/);
  });
});

describe('break answer (PostgreSQL)', () => {
  it('stores the answer at clock-out and lets a manager change it', async () => {
    const manager = await prisma.user.create({
      data: { firstName: 'Nadia', lastName: 'Benali', email: 'nadia@trinity.com', role: 'manager' },
    });
    await prisma.team.create({
      data: { name: 'Support', managerId: manager.id, breakMinutes: 60, members: { create: { userId } } },
    });
    await toggleClock(userId, new Date('2026-10-05T07:00:00Z'), THRESHOLD_HOURS);
    const { session } = await toggleClock(userId, new Date('2026-10-05T14:30:00Z'), THRESHOLD_HOURS, false);
    const now = new Date('2026-10-06T08:00:00Z');
    const total = async () =>
      (
        await getClockSummary(
          userId,
          { from: '2026-10-05', to: '2026-10-05', groupBy: 'day' },
          { now, anomalyThresholdHours: THRESHOLD_HOURS, timezone: 'Europe/Paris' }
        )
      ).totalMinutes;
    expect(await total()).toBe(450);

    const caller = { id: manager.id, role: 'manager' as const };
    const times = { clockIn: session.clockIn, clockOut: session.clockOut!, reason: 'Pause prise' };
    await correctClock(caller, session.id, { ...times, breakTaken: true }, now, THRESHOLD_HOURS);
    expect(await total()).toBe(390);
    // Absent: the answer is kept
    await correctClock(caller, session.id, times, now, THRESHOLD_HOURS);
    expect(await total()).toBe(390);
  });
});

describe('createClock (PostgreSQL)', () => {
  const NOW = new Date('2026-10-07T16:00:00Z');
  let manager: { id: string; role: 'manager' };
  const day = {
    clockIn: new Date('2026-10-05T07:00:00Z'),
    clockOut: new Date('2026-10-05T15:00:00Z'),
    reason: 'Badge oublié toute la journée',
  };
  const summaryOf = (from: string, to = from) =>
    getClockSummary(
      userId,
      { from, to, groupBy: 'day' },
      { now: NOW, anomalyThresholdHours: THRESHOLD_HOURS, timezone: 'Europe/Paris' }
    );

  beforeEach(async () => {
    const nadia = await prisma.user.create({
      data: { firstName: 'Nadia', lastName: 'Benali', email: 'nadia.benali@trinity.com', role: 'manager' },
    });
    await prisma.team.create({
      data: { name: 'Support N1', managerId: nadia.id, breakMinutes: 60, members: { create: { userId } } },
    });
    manager = { id: nadia.id, role: 'manager' };
  });

  it('stores a traced day, counted with the break of the team', async () => {
    const session = await createClock(manager, userId, day, NOW, THRESHOLD_HOURS);

    expect(session).toMatchObject({ status: 'closed', workedMinutes: 480, breakMinutes: 60 });
    expect(await prisma.clock.findUniqueOrThrow({ where: { id: session.id } })).toMatchObject({
      userId,
      correctedById: manager.id,
      correctionReason: day.reason,
      breakSkipped: false,
    });
    expect((await summaryOf('2026-10-05')).totalMinutes).toBe(420);
  });

  it('takes nothing off a day declared without break', async () => {
    await createClock(manager, userId, { ...day, breakTaken: false }, NOW, THRESHOLD_HOURS);
    expect((await summaryOf('2026-10-05')).totalMinutes).toBe(480);
  });

  it('answers 409 against a closed session, and accepts a day that touches it', async () => {
    await createClock(manager, userId, day, NOW, THRESHOLD_HOURS);

    await expect(
      createClock(manager, userId, { ...day, clockIn: new Date('2026-10-05T14:59:00Z'), clockOut: new Date('2026-10-05T18:00:00Z') }, NOW, THRESHOLD_HOURS)
    ).rejects.toMatchObject({ status: 409, code: 'CONFLICT' });
    await createClock(manager, userId, { ...day, clockIn: day.clockOut, clockOut: new Date('2026-10-05T18:00:00Z') }, NOW, THRESHOLD_HOURS);

    expect(await prisma.clock.count({ where: { userId } })).toBe(2);
  });

  it('answers 409 after the start of an open session, which runs until further notice', async () => {
    await toggleClock(userId, new Date('2026-10-06T07:00:00Z'), THRESHOLD_HOURS);

    await expect(
      createClock(manager, userId, { ...day, clockIn: new Date('2026-10-07T07:00:00Z'), clockOut: new Date('2026-10-07T12:00:00Z') }, NOW, THRESHOLD_HOURS)
    ).rejects.toMatchObject({ status: 409 });
    // The day before is free
    await createClock(manager, userId, day, NOW, THRESHOLD_HOURS);
    expect(await prisma.clock.count({ where: { userId } })).toBe(2);
  });

  it('answers 404 for an anonymized employee', async () => {
    await prisma.user.update({ where: { id: userId }, data: { deletedAt: NOW } });

    await expect(createClock(manager, userId, day, NOW, THRESHOLD_HOURS)).rejects.toMatchObject({ status: 404 });
    expect(await prisma.clock.count()).toBe(0);
  });

  it('never lets two concurrent creations of the same day both pass', async () => {
    const results = await Promise.allSettled([
      createClock(manager, userId, day, NOW, THRESHOLD_HOURS),
      createClock(manager, userId, day, NOW, THRESHOLD_HOURS),
    ]);

    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find(r => r.status === 'rejected');
    expect(rejected?.status === 'rejected' && rejected.reason).toMatchObject({ status: 409 });
    expect(await prisma.clock.count({ where: { userId } })).toBe(1);
  });

  it('serializes with a correction of the same employee', async () => {
    const evening = await prisma.clock.create({
      data: { userId, clockIn: new Date('2026-10-05T18:00:00Z'), clockOut: new Date('2026-10-05T20:00:00Z') },
    });

    const results = await Promise.allSettled([
      createClock(manager, userId, day, NOW, THRESHOLD_HOURS),
      correctClock(manager, evening.id, day, NOW, THRESHOLD_HOURS),
    ]);

    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find(r => r.status === 'rejected');
    expect(rejected?.status === 'rejected' && rejected.reason).toMatchObject({ status: 409 });
  });
});
