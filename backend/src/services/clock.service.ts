import { Prisma, type Clock } from '@prisma/client';
import { DateTime } from 'luxon';
import AppError from '../errors/AppError';
import prisma from '../lib/prisma';
import type {
  ClockHistoryQuery,
  ClockSummaryQuery,
  CorrectClockBody,
  CreateClockBody,
} from '../schemas/clock.schema';
import {
  AUTO_BREAK_THRESHOLD_MINUTES,
  sessionMinutes,
  sessionStatus,
  summarizeSessions,
  type HoursSummary,
  type SessionStatus,
} from './hours.service';
import { listDaysOff, type DayOff } from './leave.service';
import { isManagerOfEmployee, isSelf, resolveUserId, type Caller } from './scope.service';

// Session object of the contract, section 6
export type SessionDto = {
  id: string;
  userId: string;
  clockIn: Date;
  clockOut: Date | null;
  workedMinutes: number | null;
  breakMinutes: number;
  breakSkipped: boolean;
  status: SessionStatus;
};

export type ToggleResult = { action: 'clockIn' | 'clockOut'; session: SessionDto };

export function toSessionDto(clock: Clock, now: Date, anomalyThresholdHours: number): SessionDto {
  const status = sessionStatus(clock, now, anomalyThresholdHours);
  return {
    id: clock.id,
    userId: clock.userId,
    clockIn: clock.clockIn,
    clockOut: clock.clockOut,
    // Only a finished, trusted session has a duration
    workedMinutes: status === 'closed' ? sessionMinutes(clock, now) : null,
    breakMinutes: clock.breakMinutes,
    breakSkipped: clock.breakSkipped,
    status,
  };
}

const concurrentClock = () =>
  new AppError(409, 'CONFLICT', 'Un pointage est déjà en cours de traitement, réessayez');

// Several teams: the shortest break; a team without one is ignored. Read when the
// session is created, so a later change of the team never rewrites a past day
async function teamBreakMinutes(tx: Prisma.TransactionClient, userId: string): Promise<number> {
  const { _min } = await tx.team.aggregate({
    where: { members: { some: { userId } } },
    _min: { breakMinutes: true },
  });
  return _min.breakMinutes ?? 0;
}

// POST /clocks: clock in without an open session, clock out otherwise.
// breakTaken: the answer to "Avez-vous pris votre pause ?", only read when clocking out
export async function toggleClock(
  userId: string,
  now: Date,
  anomalyThresholdHours: number,
  breakTaken?: boolean
): Promise<ToggleResult> {
  try {
    return await prisma.$transaction(async tx => {
      // The access JWT outlives an anonymization (15 min); FOR SHARE waits for a running one
      const [account] = await tx.$queryRaw<{ deleted_at: Date | null }[]>`
        SELECT deleted_at FROM users WHERE id = ${userId}::uuid FOR SHARE`;
      if (!account || account.deleted_at) {
        throw new AppError(401, 'UNAUTHENTICATED', 'Session absente ou expirée');
      }

      const open = await tx.clock.findFirst({ where: { userId, clockOut: null } });

      // updateMany is a single UPDATE ... WHERE clock_out IS NULL: if a concurrent
      // request closed the session first, it matches no row instead of overwriting it.
      // now is read before the transaction: a session opened by a later concurrent
      // request must not be closed before its start (CHECK clocks_out_after_in)
      const close = async (clock: Clock, breakSkipped = false) => {
        const { count } = await tx.clock.updateMany({
          where: { id: clock.id, clockOut: null, clockIn: { lt: now } },
          data: { clockOut: now, breakSkipped },
        });
        if (count === 0) throw concurrentClock();
        return { ...clock, clockOut: now, breakSkipped };
      };

      if (open && sessionStatus(open, now, anomalyThresholdHours) === 'open') {
        const longDay =
          sessionMinutes({ ...open, clockOut: now }, now) > AUTO_BREAK_THRESHOLD_MINUTES;
        const closed = await close(open, longDay && breakTaken === false);
        return { action: 'clockOut', session: toSessionDto(closed, now, anomalyThresholdHours) };
      }

      // An answer is only for a clock-out: the session was closed meanwhile (other device)
      // or has become an anomaly. Clocking in instead would open a day nobody asked for
      if (breakTaken !== undefined) throw concurrentClock();

      // Forgotten clock-out: close it so the employee is not blocked. It stays an anomaly,
      // until a manager corrects it (PUT /clocks/:id)
      if (open) await close(open);

      const created = await tx.clock.create({
        data: { userId, clockIn: now, breakMinutes: await teamBreakMinutes(tx, userId) },
      });
      // A later request closed a session after this now: clocking in at now would overlap it.
      // Checked after the insert: from then on the unique index holds back any other clock-in
      const closedLater = await tx.clock.count({ where: { userId, clockOut: { gt: now } } });
      if (closedLater > 0) throw concurrentClock();
      return { action: 'clockIn', session: toSessionDto(created, now, anomalyThresholdHours) };
    });
  } catch (err) {
    // Unique index clocks_one_open_session_per_user: a concurrent request opened a session first
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw concurrentClock();
    }
    throw err;
  }
}

const forbidden = () => new AppError(403, 'FORBIDDEN', 'Droits insuffisants pour cette action');

// GET /users/:id/clocks...
export async function authorizeClockRead(caller: Caller, id: string): Promise<string> {
  const userId = resolveUserId(caller, id);
  if (isSelf(caller, userId)) return userId;

  // An employee only reads their own clocks. Deliberately before the 404 check (unlike
  // scope.service.ts): the answer is the same whether the user exists or not
  if (caller.role === 'employee') throw forbidden();

  // A missing user is a 404, not a 403 (see scope.service.ts)
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
  if (!user) throw new AppError(404, 'NOT_FOUND', 'Utilisateur introuvable');

  if (!(await isManagerOfEmployee(caller, userId))) throw forbidden();
  return userId;
}

// GET /users/:id/clocks/current: the open session, or null.
export async function getCurrentSession(
  userId: string,
  now: Date,
  anomalyThresholdHours: number
): Promise<SessionDto | null> {
  const open = await prisma.clock.findFirst({ where: { userId, clockOut: null } });
  return open ? toSessionDto(open, now, anomalyThresholdHours) : null;
}

// Local days (YYYY-MM-DD, both inclusive) to UTC bounds on clockIn
export function clockInRange(
  from: string | undefined,
  to: string | undefined,
  timezone: string
): Prisma.DateTimeFilter | undefined {
  if (!from && !to) return undefined;

  const range: Prisma.DateTimeFilter = {};
  if (from) range.gte = DateTime.fromISO(from, { zone: timezone }).startOf('day').toJSDate();

  if (to)
    range.lt = DateTime.fromISO(to, { zone: timezone }).plus({ days: 1 }).startOf('day').toJSDate();
  return range;
}

export type Paginated<T> = {
  data: T[];
  meta: { page: number; limit: number; total: number };
};

export type ClockReadOptions = {
  now: Date;
  anomalyThresholdHours: number;
  timezone: string;
};

// SQL twin of sessionStatus (hours.service.ts): Prisma cannot compare two columns.
// tests/db checks that both agree
function statusCondition(
  status: SessionStatus,
  now: Date,
  anomalyThresholdHours: number
): Prisma.Sql {
  const isAnomaly = Prisma.sql`(corrected_by IS NULL AND COALESCE(clock_out, ${now}::timestamptz) - clock_in
    > make_interval(secs => ${anomalyThresholdHours * 3600}::float8))`;
  if (status === 'anomaly') return isAnomaly;
  return status === 'open'
    ? Prisma.sql`clock_out IS NULL AND NOT ${isAnomaly}`
    : Prisma.sql`clock_out IS NOT NULL AND NOT ${isAnomaly}`;
}

// GET /users/:id/clocks (one user) and GET /teams/:id/clocks (its members): paginated, most recent first
export async function listSessions(
  userIds: string | string[],
  filters: ClockHistoryQuery,
  options: ClockReadOptions
): Promise<Paginated<SessionDto>> {
  const { from, to, status, page, limit } = filters;
  const { now, anomalyThresholdHours, timezone } = options;

  const where: Prisma.ClockWhereInput = {
    userId: typeof userIds === 'string' ? userIds : { in: userIds },
    clockIn: clockInRange(from, to, timezone),
  };
  const orderBy: Prisma.ClockOrderByWithRelationInput[] = [{ clockIn: 'desc' }, { id: 'desc' }];
  const skip = (page - 1) * limit;
  const toDto = (clock: Clock) => toSessionDto(clock, now, anomalyThresholdHours);

  if (!status) {
    const [rows, total] = await Promise.all([
      prisma.clock.findMany({ where, orderBy, skip, take: limit }),
      prisma.clock.count({ where }),
    ]);
    return { data: rows.map(toDto), meta: { page, limit, total } };
  }

  const range = clockInRange(from, to, timezone);
  const matching = Prisma.sql`
    FROM clocks
    WHERE user_id = ANY(${[userIds].flat()}::uuid[])
      ${range?.gte ? Prisma.sql`AND clock_in >= ${range.gte}::timestamptz` : Prisma.empty}
      ${range?.lt ? Prisma.sql`AND clock_in < ${range.lt}::timestamptz` : Prisma.empty}
      AND ${statusCondition(status, now, anomalyThresholdHours)}`;
  const [ids, [{ total }]] = await Promise.all([
    prisma.$queryRaw<{ id: string }[]>(
      Prisma.sql`SELECT id ${matching} ORDER BY clock_in DESC, id DESC LIMIT ${limit} OFFSET ${skip}`
    ),
    prisma.$queryRaw<{ total: number }[]>(Prisma.sql`SELECT COUNT(*)::int AS total ${matching}`),
  ]);
  const rows = ids.length
    ? await prisma.clock.findMany({ where: { id: { in: ids.map(({ id }) => id) } }, orderBy })
    : [];
  return { data: rows.map(toDto), meta: { page, limit, total } };
}

export type ClockSummary = HoursSummary & {
  userId: string;
  from: string;
  to: string;
  groupBy: ClockSummaryQuery['groupBy'];
  daysOff: DayOff[];
};

// GET /users/:id/clocks/summary: worked minutes per local day or ISO week
export async function getClockSummary(
  userId: string,
  query: ClockSummaryQuery,
  options: ClockReadOptions
): Promise<ClockSummary> {
  const { from, to, groupBy } = query;
  const { now, anomalyThresholdHours, timezone } = options;

  // Same rule as the history: a session belongs to the day of its clock-in
  const [sessions, daysOff] = await Promise.all([
    prisma.clock.findMany({
      where: { userId, clockIn: clockInRange(from, to, timezone) },
      select: {
        clockIn: true,
        clockOut: true,
        correctedById: true,
        breakMinutes: true,
        breakSkipped: true,
      },
      orderBy: { clockIn: 'asc' },
    }),
    listDaysOff(userId, from, to),
  ]);

  const summary = summarizeSessions(sessions, { groupBy, timezone, now, anomalyThresholdHours });
  return { userId, from, to, groupBy, daysOff, ...summary };
}

// Only a past session is written by hand: clockOut > clockIn, so clockIn is past too
function assertPast(clockOut: Date, now: Date): void {
  if (clockOut > now) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Le champ clockOut est invalide', [
      { field: 'clockOut', issue: 'too_big' },
    ]);
  }
}

const userNotFound = () => new AppError(404, 'NOT_FOUND', 'Utilisateur introuvable');

// Serializes hand-written sessions of one employee; NO KEY UPDATE lets the clocks FK through. Anonymized: 404
async function lockActiveEmployee(tx: Prisma.TransactionClient, userId: string): Promise<void> {
  const [owner] = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM users WHERE id = ${userId}::uuid AND deleted_at IS NULL FOR NO KEY UPDATE`;
  if (!owner) throw userNotFound();
}

// Sessions are [clockIn, clockOut): touching sessions do not overlap, an open session
// runs until further notice. The caller has locked the employee first
async function assertNoOverlap(
  tx: Prisma.TransactionClient,
  userId: string,
  clockIn: Date,
  clockOut: Date,
  exceptId?: string
): Promise<void> {
  const overlapping = await tx.clock.findFirst({
    where: {
      userId,
      id: { not: exceptId },
      clockIn: { lt: clockOut },
      OR: [{ clockOut: null }, { clockOut: { gt: clockIn } }],
    },
    select: { id: true },
  });
  if (overlapping) {
    throw new AppError(409, 'CONFLICT', 'La session chevauche une autre session de ce salarié');
  }
}

// PUT /clocks/:id: a manager of the employee, the manager themselves, or the admin rewrites a session.
// The route already refused employees (requireRole), so no lookup is made for them.
export async function correctClock(
  caller: Caller,
  clockId: string,
  body: CorrectClockBody,
  now: Date,
  anomalyThresholdHours: number
): Promise<SessionDto> {
  const { clockIn, clockOut, reason, breakTaken } = body;

  // A missing session is a 404, not a 403 (same order as authorizeClockRead)
  const existing = await prisma.clock.findUnique({
    where: { id: clockId },
    select: { userId: true, user: { select: { deletedAt: true } } },
  });
  if (!existing) throw new AppError(404, 'NOT_FOUND', 'Session introuvable');
  // Before the scope: an anonymized account has left its teams, its manager would get a 403
  if (existing.user.deletedAt) throw userNotFound();

  // A manager may correct their own clocks (team decision), even outside any team they manage;
  // correctedById then equals the owner, so self-corrections stay visible
  const ownManagerSession = caller.role === 'manager' && isSelf(caller, existing.userId);
  if (!ownManagerSession && !(await isManagerOfEmployee(caller, existing.userId)))
    throw forbidden();

  assertPast(clockOut, now);

  const updated = await prisma.$transaction(async tx => {
    await lockActiveEmployee(tx, existing.userId);
    await assertNoOverlap(tx, existing.userId, clockIn, clockOut, clockId);

    // A concurrent POST /clocks closing this session waits for this UPDATE, then matches
    // no open session and answers 409 (see toggleClock)
    return tx.clock.update({
      where: { id: clockId },
      data: {
        clockIn,
        clockOut,
        correctedById: caller.id,
        correctionReason: reason,
        ...(breakTaken !== undefined && { breakSkipped: !breakTaken }),
      },
    });
  });

  // correctedById is set: the session leaves the anomaly state, even beyond the threshold
  return toSessionDto(updated, now, anomalyThresholdHours);
}

// POST /users/:id/clocks: same callers as PUT /clocks/:id, for a day the employee never clocked.
// Traced like a correction (corrected_by, correction_reason)
export async function createClock(
  caller: Caller,
  id: string,
  body: CreateClockBody,
  now: Date,
  anomalyThresholdHours: number
): Promise<SessionDto> {
  const { clockIn, clockOut, reason, breakTaken } = body;
  const userId = resolveUserId(caller, id);

  // An unknown or anonymized user is a 404, before any scope check (same order as correctClock)
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { role: true, deletedAt: true },
  });
  if (!user || user.deletedAt) throw userNotFound();

  // The admin never clocks, so no session is created for them
  if (user.role === 'admin') throw forbidden();
  const ownManagerSession = caller.role === 'manager' && isSelf(caller, userId);
  if (!ownManagerSession && !(await isManagerOfEmployee(caller, userId))) throw forbidden();

  assertPast(clockOut, now);

  const created = await prisma.$transaction(async tx => {
    await lockActiveEmployee(tx, userId);
    await assertNoOverlap(tx, userId, clockIn, clockOut);

    // Same break as a clock-in made today
    return tx.clock.create({
      data: {
        userId,
        clockIn,
        clockOut,
        correctedById: caller.id,
        correctionReason: reason,
        breakMinutes: await teamBreakMinutes(tx, userId),
        breakSkipped: breakTaken === false,
      },
    });
  });

  return toSessionDto(created, now, anomalyThresholdHours);
}
