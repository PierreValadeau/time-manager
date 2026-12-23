import type { Prisma } from '@prisma/client';
import AppError from '../errors/AppError';
import prisma from '../lib/prisma';
import type { ReportQuery } from '../schemas/report.schema';
import { clockInRange } from './clock.service';
import type { ClockSession } from './hours.service';
import { approvedLeaveDays } from './leave.service';
import { computeReport, type ReportOptions } from './kpi.service';
import { type Caller, isTeamManager } from './scope.service';

export type ReportSettings = Omit<ReportOptions, 'from' | 'to' | 'createdAt' | 'leaveDays'>;

type Kpi<Unit extends string> = { value: number | null; unit: Unit };

export type Report = {
  from: string;
  to: string;
  scope: { teamId: string | null; employees: number };
  kpis: {
    punctualityRate: Kpi<'percent'>;
    overtimeMinutes: Kpi<'minutes'>;
  };
  byTeam: {
    teamId: string;
    name: string;
    punctualityRate: number | null;
    overtimeMinutes: number | null;
  }[];
};

const reportTeamSelect = {
  id: true,
  name: true,
  members: {
    where: { user: { role: { not: 'admin' } } },
    select: { user: { select: { id: true, createdAt: true } } },
  },
} satisfies Prisma.TeamSelect;

type ReportTeamRecord = Prisma.TeamGetPayload<{ select: typeof reportTeamSelect }>;

// With teamId: that team only (404, then 403). Without: the caller's teams, or every team for the admin
async function loadTeams(actor: Caller, teamId: string | undefined): Promise<ReportTeamRecord[]> {
  if (teamId) {
    const team = await prisma.team.findUnique({ where: { id: teamId }, select: reportTeamSelect });
    if (!team) throw new AppError(404, 'NOT_FOUND', 'Équipe introuvable');
    if (!(await isTeamManager(actor, teamId))) {
      throw new AppError(403, 'FORBIDDEN', 'Droits insuffisants pour cette action');
    }
    return [team];
  }

  return prisma.team.findMany({
    where: actor.role === 'admin' ? {} : { managerId: actor.id },
    select: reportTeamSelect,
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });
}

// GET /reports: punctuality and overtime, overall and per team
export async function getReport(
  actor: Caller,
  query: ReportQuery,
  settings: ReportSettings
): Promise<Report> {
  const { from, to, teamId } = query;
  const teams = await loadTeams(actor, teamId);

  const employees = new Map<string, Date>();
  for (const team of teams) {
    for (const { user } of team.members) employees.set(user.id, user.createdAt);
  }

  // One query for every employee; a session belongs to the day of its clock-in
  const clocks = employees.size
    ? await prisma.clock.findMany({
        where: {
          userId: { in: [...employees.keys()] },
          clockIn: clockInRange(from, to, settings.timezone),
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

  const leaveDays = await approvedLeaveDays([...employees.keys()], from, to);
  const report = computeReport(
    teams.map(team => ({
      teamId: team.id,
      name: team.name,
      memberIds: team.members.map(member => member.user.id),
    })),
    [...employees].map(([userId, createdAt]) => ({
      userId,
      createdAt,
      sessions: byUser.get(userId) ?? [],
      leaveDays: leaveDays.get(userId),
    })),
    { ...settings, from, to }
  );

  return {
    from,
    to,
    scope: { teamId: teamId ?? null, employees: report.employees },
    kpis: {
      punctualityRate: { value: report.punctualityRate, unit: 'percent' },
      overtimeMinutes: { value: report.overtimeMinutes, unit: 'minutes' },
    },
    byTeam: report.byTeam,
  };
}
