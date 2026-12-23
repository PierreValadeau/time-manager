import { Prisma, type Leave, type LeaveStatus } from '@prisma/client';
import AppError from '../errors/AppError';
import { isPublicHoliday } from '../lib/holidays';
import prisma from '../lib/prisma';
import type { CreateLeaveBody, DecideLeaveBody, ListLeavesQuery } from '../schemas/leave.schema';
import type { Paginated } from './clock.service';
import { periodKey } from './hours.service';
import { isManagerOfEmployee, isSelf, type Caller } from './scope.service';

export type LeaveDto = {
  id: string;
  userId: string;
  startDate: string;
  endDate: string;
  status: LeaveStatus;
  approvedBy: string | null;
  createdAt: Date;
};

const DAY_MS = 86_400_000;

// A DATE column is read and written as UTC midnight, whatever APP_TIMEZONE
const toDate = (day: string) => new Date(`${day}T00:00:00Z`);
const toDay = (date: Date) => date.toISOString().slice(0, 10);

export const toLeaveDto = (leave: Leave): LeaveDto => ({
  id: leave.id,
  userId: leave.userId,
  startDate: toDay(leave.startDate),
  endDate: toDay(leave.endDate),
  status: leave.status,
  approvedBy: leave.approvedById,
  createdAt: leave.createdAt,
});

const forbidden = () => new AppError(403, 'FORBIDDEN', 'Droits insuffisants pour cette action');
const notFound = () => new AppError(404, 'NOT_FOUND', 'Congé introuvable');

// Every leave write locks its owner first: two concurrent writes cannot both pass the checks.
async function lockOwner(tx: Prisma.TransactionClient, userId: string): Promise<boolean> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM users WHERE id = ${userId}::uuid AND deleted_at IS NULL FOR NO KEY UPDATE`;
  return rows.length > 0;
}

// A rejected leave does not block its days
async function assertNoOverlap(
  tx: Prisma.TransactionClient,
  userId: string,
  startDate: Date,
  endDate: Date,
  exceptId?: string
): Promise<void> {
  const overlapping = await tx.leave.findFirst({
    where: {
      userId,
      id: { not: exceptId },
      status: { in: ['pending', 'approved'] },
      startDate: { lte: endDate },
      endDate: { gte: startDate },
    },
    select: { id: true },
  });
  if (overlapping) {
    throw new AppError(409, 'CONFLICT', 'Ce congé en chevauche un autre, en attente ou approuvé');
  }
}

// POST /leaves: a past leave is accepted (declared late), the manager still has to approve it
export async function createLeave(userId: string, body: CreateLeaveBody): Promise<LeaveDto> {
  const startDate = toDate(body.startDate);
  const endDate = toDate(body.endDate);

  return prisma.$transaction(async tx => {
    // The access JWT outlives an anonymization (15 min)
    if (!(await lockOwner(tx, userId))) {
      throw new AppError(401, 'UNAUTHENTICATED', 'Session absente ou expirée');
    }
    await assertNoOverlap(tx, userId, startDate, endDate);
    return toLeaveDto(await tx.leave.create({ data: { userId, startDate, endDate } }));
  });
}

// GET /users/:id/leaves: the caller's access is checked by the controller
export async function listUserLeaves(
  userId: string,
  { status, page, limit }: ListLeavesQuery
): Promise<Paginated<LeaveDto>> {
  const where: Prisma.LeaveWhereInput = { userId, status };
  const [rows, total] = await Promise.all([
    prisma.leave.findMany({
      where,
      orderBy: [{ startDate: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.leave.count({ where }),
  ]);
  return { data: rows.map(toLeaveDto), meta: { page, limit, total } };
}

export type ManagedLeaveDto = LeaveDto & {
  user: { id: string; firstName: string; lastName: string };
};

// GET /leaves: the leaves the caller may decide on, i.e. their own and those of their teams, or everyone's for the admin
export async function listManagedLeaves(
  caller: Caller,
  { status, page, limit }: ListLeavesQuery
): Promise<Paginated<ManagedLeaveDto>> {
  const where: Prisma.LeaveWhereInput = {
    status,
    user: {
      deletedAt: null,
      ...(caller.role !== 'admin' && {
        OR: [{ id: caller.id }, { memberships: { some: { team: { managerId: caller.id } } } }],
      }),
    },
  };
  const order = status === 'pending' ? 'asc' : 'desc';
  const [rows, total] = await Promise.all([
    prisma.leave.findMany({
      where,
      include: { user: { select: { id: true, firstName: true, lastName: true } } },
      orderBy: [{ startDate: order }, { id: order }],
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.leave.count({ where }),
  ]);
  return {
    data: rows.map(({ user, ...leave }) => ({ ...toLeaveDto(leave), user })),
    meta: { page, limit, total },
  };
}

// PUT /leaves/:id: a decision can be changed afterwards, e.g. to undo a mistake
export async function decideLeave(
  caller: Caller,
  leaveId: string,
  { status }: DecideLeaveBody
): Promise<LeaveDto> {
  const existing = await prisma.leave.findUnique({
    where: { id: leaveId },
    select: { userId: true },
  });
  if (!existing) throw notFound();

  // A manager decides on their own leave (team decision), even outside any team they manage
  const ownManagerLeave = caller.role === 'manager' && isSelf(caller, existing.userId);
  if (!ownManagerLeave && !(await isManagerOfEmployee(caller, existing.userId))) throw forbidden();

  return prisma.$transaction(async tx => {
    if (!(await lockOwner(tx, existing.userId))) throw notFound();
    // Read again under the lock: it may have been cancelled meanwhile
    const leave = await tx.leave.findUnique({ where: { id: leaveId } });
    if (!leave) throw notFound();

    // Its days may have been declared again since the refusal
    if (status === 'approved' && leave.status === 'rejected') {
      await assertNoOverlap(tx, leave.userId, leave.startDate, leave.endDate, leave.id);
    }
    return toLeaveDto(
      await tx.leave.update({ where: { id: leaveId }, data: { status, approvedById: caller.id } })
    );
  });
}

// DELETE /leaves/:id: the owner cancels a pending leave, or an approved one that has not started
export async function cancelLeave(
  caller: Caller,
  leaveId: string,
  now: Date,
  timezone: string
): Promise<void> {
  const existing = await prisma.leave.findUnique({
    where: { id: leaveId },
    select: { userId: true },
  });
  if (!existing) throw notFound();
  if (!isSelf(caller, existing.userId)) throw forbidden();

  await prisma.$transaction(async tx => {
    if (!(await lockOwner(tx, existing.userId))) throw notFound();
    const leave = await tx.leave.findUnique({ where: { id: leaveId } });
    if (!leave) throw notFound();

    if (leave.status === 'rejected') {
      throw new AppError(409, 'CONFLICT', 'Un congé refusé ne peut pas être annulé');
    }
    // Already counted in the KPIs: only the manager can go back on it
    if (leave.status === 'approved' && toDay(leave.startDate) <= periodKey(now, 'day', timezone)) {
      throw new AppError(
        409,
        'CONFLICT',
        'Ce congé approuvé a déjà commencé : demandez à votre manager de le refuser'
      );
    }
    await tx.leave.delete({ where: { id: leaveId } });
  });
}

// Approved leave days inside [from, to], per user; a user without leave has no entry
export async function approvedLeaveDays(
  userIds: string[],
  from: string,
  to: string
): Promise<Map<string, Set<string>>> {
  const byUser = new Map<string, Set<string>>();
  if (userIds.length === 0) return byUser;

  const first = toDate(from);
  const last = toDate(to);
  const leaves = await prisma.leave.findMany({
    where: {
      userId: { in: userIds },
      status: 'approved',
      startDate: { lte: last },
      endDate: { gte: first },
    },
    select: { userId: true, startDate: true, endDate: true },
  });

  for (const { userId, startDate, endDate } of leaves) {
    const days = byUser.get(userId) ?? new Set<string>();
    byUser.set(userId, days);
    // UTC midnights: every day lasts 24 h
    const end = Math.min(endDate.getTime(), last.getTime());
    for (let day = Math.max(startDate.getTime(), first.getTime()); day <= end; day += DAY_MS) {
      days.add(toDay(new Date(day)));
    }
  }
  return byUser;
}

export type DayOff = { day: string; reason: 'leave' | 'holiday' };

// Monday to Friday days of [from, to] without a goal: public holidays and approved leave
export async function listDaysOff(userId: string, from: string, to: string): Promise<DayOff[]> {
  const leaveDays = (await approvedLeaveDays([userId], from, to)).get(userId);
  const daysOff: DayOff[] = [];
  for (let time = toDate(from).getTime(); time <= toDate(to).getTime(); time += DAY_MS) {
    const date = new Date(time);
    const day = toDay(date);
    if (date.getUTCDay() === 0 || date.getUTCDay() === 6) continue;
    if (isPublicHoliday(day)) daysOff.push({ day, reason: 'holiday' });
    else if (leaveDays?.has(day)) daysOff.push({ day, reason: 'leave' });
  }
  return daysOff;
}
