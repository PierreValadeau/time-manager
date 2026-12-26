import { Prisma, type UserRole } from '@prisma/client';
import AppError from '../errors/AppError';
import { escapeLike } from '../lib/escapeLike';
import prisma from '../lib/prisma';
import type { ClockHistoryQuery } from '../schemas/clock.schema';
import type {
  CreateTeamInput,
  ListTeamsQuery,
  TeamSummaryQuery,
  UpdateTeamInput,
} from '../schemas/team.schema';
import {
  clockInRange,
  listSessions,
  type ClockReadOptions,
  type Paginated,
  type SessionDto,
} from './clock.service';
import type { ClockSession } from './hours.service';
import { approvedLeaveDays } from './leave.service';
import { computeTeamAverages, type TeamAverages } from './kpi.service';
import { Caller, isTeamManager } from './scope.service';

// User roles that can be added to a team
const TEAM_MEMBER_ROLES: UserRole[] = ['employee', 'manager'];

// Team object (contract, section 5)
export const teamSelect = {
  id: true,
  name: true,
  description: true,
  breakMinutes: true,
  createdAt: true,
  updatedAt: true,
  manager: { select: { id: true, firstName: true, lastName: true } },
  members: {
    select: { user: { select: { id: true, firstName: true, lastName: true } } },
    orderBy: [{ user: { lastName: 'asc' } }, { user: { firstName: 'asc' } }, { userId: 'asc' }],
  },
} satisfies Prisma.TeamSelect;

// List item (contract, section 5): memberCount instead of members
export const teamListSelect = {
  id: true,
  name: true,
  description: true,
  createdAt: true,
  updatedAt: true,
  manager: { select: { id: true, firstName: true, lastName: true } },
  _count: { select: { members: true } },
} satisfies Prisma.TeamSelect;

type TeamRecord = Prisma.TeamGetPayload<{ select: typeof teamSelect }>;
type TeamListRecord = Prisma.TeamGetPayload<{ select: typeof teamListSelect }>;

export const toTeam = ({ members, ...team }: TeamRecord) => ({
  ...team,
  members: members.map(member => member.user),
});

export const toTeamListItem = ({ _count, ...team }: TeamListRecord) => ({
  ...team,
  memberCount: _count.members,
});

// P2002 on the team name
const isTeamNameTaken = (err: unknown) => {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== 'P2002') return false;
  const target = err.meta?.target;
  const fields = Array.isArray(target) ? target : [target];
  return fields.some(field => String(field).includes('name'));
};

// P2025: the row to update or delete no longer exists
const isRecordNotFound = (err: unknown) =>
  err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2025';

function teamListWhere(actor: Caller, search: string | undefined): Prisma.TeamWhereInput {
  const where: Prisma.TeamWhereInput = {};

  if (actor.role === 'employee') {
    where.members = { some: { userId: actor.id } };
  }

  if (search) {
    where.name = { contains: escapeLike(search), mode: 'insensitive' };
  }

  return where;
}

// The admin must name the manager; a manager defaults to themselves
function resolveManagerId(actor: Caller, managerId: string | undefined) {
  if (actor.role === 'admin') {
    if (!managerId) {
      throw new AppError(400, 'VALIDATION_ERROR', 'managerId est requis', [
        { field: 'managerId', issue: 'required' },
      ]);
    }

    return managerId;
  }

  return managerId ?? actor.id;
}

const invalidManager = () =>
  new AppError(400, 'VALIDATION_ERROR', 'managerId doit désigner un manager actif', [
    { field: 'managerId', issue: 'invalid' },
  ]);

const userNotFound = () => new AppError(404, 'NOT_FOUND', 'Utilisateur introuvable');

// Checked inside the write: an anonymization or demotion (FOR UPDATE) waits for us, or we see its result
async function lockActiveUser(
  tx: Prisma.TransactionClient,
  userId: string
): Promise<UserRole | undefined> {
  const [row] = await tx.$queryRaw<{ role: UserRole }[]>`
    SELECT role FROM users WHERE id = ${userId}::uuid AND deleted_at IS NULL FOR SHARE`;
  return row?.role;
}

// Any row, anonymized included, so its memberships can still be cleaned up
async function assertUserExists(userId: string): Promise<void> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true },
  });

  if (!user) throw new AppError(404, 'NOT_FOUND', 'Utilisateur introuvable');
}

async function assertCanManageTeam(actor: Caller, teamId: string): Promise<void> {
  const team = await prisma.team.findUnique({ where: { id: teamId }, select: { id: true } });
  if (!team) {
    throw new AppError(404, 'NOT_FOUND', 'Équipe introuvable');
  }

  if (!(await isTeamManager(actor, teamId))) {
    throw new AppError(403, 'FORBIDDEN', "Seul le manager de l'équipe peut modifier l'équipe");
  }
}

export async function createTeam(actor: Caller, input: CreateTeamInput) {
  const managerId = resolveManagerId(actor, input.managerId);

  try {
    const team = await prisma.$transaction(async tx => {
      if ((await lockActiveUser(tx, managerId)) !== 'manager') throw invalidManager();
      return tx.team.create({ data: { ...input, managerId }, select: teamSelect });
    });
    return toTeam(team);
  } catch (err) {
    if (isTeamNameTaken(err)) {
      throw new AppError(409, 'CONFLICT', 'Une équipe avec ce nom existe déjà');
    }
    throw err;
  }
}

// GET /teams: paginated, sorted by name
export async function listTeams(actor: Caller, { page, limit, search }: ListTeamsQuery) {
  const where = teamListWhere(actor, search);
  const skip = (page - 1) * limit;

  const [rows, total] = await Promise.all([
    prisma.team.findMany({
      where,
      select: teamListSelect,
      orderBy: { name: 'asc' },
      skip,
      take: limit,
    }),
    prisma.team.count({ where }),
  ]);

  return { data: rows.map(toTeamListItem), meta: { page, limit, total } };
}

// GET /teams/:id -> members, any manager and the admin
export async function getTeam(actor: Caller, teamId: string) {
  const team = await prisma.team.findUnique({
    where: { id: teamId },
    select: teamSelect,
  });

  if (!team) {
    throw new AppError(404, 'NOT_FOUND', 'Équipe introuvable');
  }

  const isMember = team.members.some(member => member.user.id === actor.id);
  if (actor.role === 'employee' && !isMember) {
    throw new AppError(403, 'FORBIDDEN', 'Vous ne faites pas partie de cette équipe');
  }

  return toTeam(team);
}

// PUT /teams/:id
export async function updateTeam(actor: Caller, teamId: string, input: UpdateTeamInput) {
  await assertCanManageTeam(actor, teamId);

  try {
    const team = await prisma.$transaction(async tx => {
      if ((await lockActiveUser(tx, input.managerId)) !== 'manager') throw invalidManager();
      return tx.team.update({ where: { id: teamId }, data: input, select: teamSelect });
    });
    return toTeam(team);
  } catch (err) {
    if (isTeamNameTaken(err)) {
      throw new AppError(409, 'CONFLICT', 'Une équipe avec ce nom existe déjà');
    }

    if (isRecordNotFound(err)) {
      throw new AppError(404, 'NOT_FOUND', 'Équipe introuvable');
    }

    throw err;
  }
}

// DELETE /teams/:id
export async function deleteTeam(actor: Caller, teamId: string): Promise<void> {
  await assertCanManageTeam(actor, teamId);
  try {
    await prisma.team.delete({ where: { id: teamId } });
  } catch (err) {
    if (isRecordNotFound(err)) {
      throw new AppError(404, 'NOT_FOUND', 'Équipe introuvable');
    }

    throw err;
  }
}

// PUT /teams/:id/members/:userId: idempotent
export async function addTeamMember(actor: Caller, teamId: string, userId: string): Promise<void> {
  await assertCanManageTeam(actor, teamId);

  await prisma.$transaction(async tx => {
    const role = await lockActiveUser(tx, userId);
    if (!role) throw userNotFound();
    // An admin in a team would give that team's manager rights over the admin account
    if (!TEAM_MEMBER_ROLES.includes(role)) {
      throw new AppError(400, 'VALIDATION_ERROR', "Ce compte ne peut pas être membre d'une équipe", [
        { field: 'userId', issue: 'invalid' },
      ]);
    }
    await tx.teamMember.upsert({
      where: { teamId_userId: { teamId, userId } },
      create: { teamId, userId },
      update: {},
    });
  });
}

// DELETE /teams/:id/members/:userId: the user account itself is untouched
export async function removeTeamMember(
  actor: Caller,
  teamId: string,
  userId: string
): Promise<void> {
  await assertCanManageTeam(actor, teamId);
  await assertUserExists(userId);

  await prisma.teamMember.deleteMany({ where: { teamId, userId } });
}

export type TeamSummary = TeamAverages & {
  teamId: string;
  from: string;
  to: string;
};

// GET /teams/:id/summary: daily and weekly averages of the members
export async function getTeamSummary(
  actor: Caller,
  teamId: string,
  query: TeamSummaryQuery,
  options: ClockReadOptions
): Promise<TeamSummary> {
  const { from, to } = query;
  const { now, anomalyThresholdHours, timezone } = options;

  const team = await prisma.team.findUnique({
    where: { id: teamId },
    select: {
      members: {
        // Same order as GET /teams/:id, plus createdAt for the weekly average
        orderBy: teamSelect.members.orderBy,
        select: { user: { select: { ...teamSelect.members.select.user.select, createdAt: true } } },
      },
    },
  });
  if (!team) throw new AppError(404, 'NOT_FOUND', 'Équipe introuvable');

  if (!(await isTeamManager(actor, teamId))) {
    throw new AppError(403, 'FORBIDDEN', 'Droits insuffisants pour cette action');
  }

  const members = team.members.map(member => member.user);
  // One query for the whole team; a session belongs to the day of its clock-in
  const clocks = members.length
    ? await prisma.clock.findMany({
        where: {
          userId: { in: members.map(m => m.id) },
          clockIn: clockInRange(from, to, timezone),
        },
        select: {
          userId: true,
          clockIn: true,
          clockOut: true,
          correctedById: true,
          breakMinutes: true,
          breakSkipped: true,
        },
        orderBy: { clockIn: 'asc' },
      })
    : [];

  const byUser = new Map<string, ClockSession[]>();
  for (const { userId, ...session } of clocks) {
    const sessions = byUser.get(userId);
    if (sessions) sessions.push(session);
    else byUser.set(userId, [session]);
  }

  const leaveDays = await approvedLeaveDays(members.map(m => m.id), from, to);
  const averages = computeTeamAverages(
    members.map(({ id, firstName, lastName, createdAt }) => ({
      userId: id,
      firstName,
      lastName,
      createdAt,
      sessions: byUser.get(id) ?? [],
      leaveDays: leaveDays.get(id),
    })),
    { from, to, timezone, now, anomalyThresholdHours }
  );
  return { teamId, from, to, ...averages };
}

type MemberName = { id: string; firstName: string; lastName: string };

export type TeamSessionDto = SessionDto & { user: MemberName };

// GET /teams/:id/clocks: sessions of the current members, e.g. ?status=anomaly for the manager dashboard
export async function listTeamSessions(
  actor: Caller,
  teamId: string,
  filters: ClockHistoryQuery,
  options: ClockReadOptions
): Promise<Paginated<TeamSessionDto>> {
  const team = await prisma.team.findUnique({
    where: { id: teamId },
    select: { members: { select: { user: { select: teamSelect.members.select.user.select } } } },
  });
  if (!team) throw new AppError(404, 'NOT_FOUND', 'Équipe introuvable');

  if (!(await isTeamManager(actor, teamId))) {
    throw new AppError(403, 'FORBIDDEN', 'Droits insuffisants pour cette action');
  }

  const members = new Map(team.members.map(({ user }) => [user.id, user]));
  if (members.size === 0) {
    return { data: [], meta: { page: filters.page, limit: filters.limit, total: 0 } };
  }

  const { data, meta } = await listSessions([...members.keys()], filters, options);
  return { data: data.map(session => ({ ...session, user: members.get(session.userId)! })), meta };
}
