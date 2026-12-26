import { describe, it, expect } from 'vitest';
import prisma from '../../../src/lib/prisma';
import AppError from '../../../src/errors/AppError';
import { anonymizeUser } from '../../../src/services/user.service';
import { createTeam, deleteTeam, getTeam, getTeamSummary, listTeams, listTeamSessions, addTeamMember, removeTeamMember } from '../../../src/services/team.service';

// Real database, nothing mocked: the cascade and the unique constraint come from PostgreSQL
const admin = { id: 'admin-id', role: 'admin' as const };

// setup.ts empties every table before each test: each test creates its own rows
const createUser = (email: string, role: 'employee' | 'manager' | 'admin') =>
  prisma.user.create({ data: { firstName: 'Test', lastName: role, email, role } });

describe('deleteTeam (PostgreSQL)', () => {
  it('deletes the memberships but keeps the users', async () => {
    // Arrange: a manager, an employee, a team with the employee as member
    const manager = await createUser('manager@trinity.com', 'manager');
    const employee = await createUser('employee@trinity.com', 'employee');
    const team = await prisma.team.create({
      data: {
        name: 'Team A',
        managerId: manager.id,
        members: { create: { userId: employee.id } },
      },
    });

    // Act
    await deleteTeam(admin, team.id);

    // Assert: the team and its team_members rows are gone, both users are still there
    expect(await prisma.team.findUnique({ where: { id: team.id } })).toBeNull();
    expect(await prisma.teamMember.count({ where: { teamId: team.id } })).toBe(0);
    expect(await prisma.user.count()).toBe(2);
  });
});

describe('createTeam (PostgreSQL)', () => {
  it('turns the unique violation on name into a 409', async () => {
    const manager = await createUser('manager@trinity.com', 'manager');
    await createTeam(admin, { name: 'Team A', managerId: manager.id });

    const err = await createTeam(admin, { name: 'Team A', managerId: manager.id }).catch(e => e);
    expect(err).toBeInstanceOf(AppError);
    expect(err).toMatchObject({ status: 409, code: 'CONFLICT' });
    expect(await prisma.team.count()).toBe(1);
  });

  it('stores description null', async () => {
    const manager = await createUser('manager@trinity.com', 'manager');
    const team = await createTeam(admin, { name: 'Team A', description: null, managerId: manager.id });

    expect(team.description).toBeNull();
    expect((await prisma.team.findUnique({ where: { id: team.id } }))!.description).toBeNull();
  });
});

describe('getTeam (PostgreSQL)', () => {
  it('sorts the members by last name, first name, then id for namesakes', async () => {
    const manager = await createUser('manager@trinity.com', 'manager');
    // Ids in the reverse order of the names, so sorting by id alone gives the wrong answer;
    // the two Camille Martin only differ by id
    const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
    const people = [
      { id: id(1), firstName: 'Camille', lastName: 'Martin', email: 'c1@trinity.com' },
      { id: id(2), firstName: 'Camille', lastName: 'Martin', email: 'c2@trinity.com' },
      { id: id(3), firstName: 'Zoé', lastName: 'Durand', email: 'zoe@trinity.com' },
      { id: id(4), firstName: 'Anna', lastName: 'Durand', email: 'anna@trinity.com' },
    ];
    await prisma.user.createMany({ data: people });
    const team = await prisma.team.create({
      data: {
        name: 'Team A',
        managerId: manager.id,
        members: { create: people.map(person => ({ userId: person.id })) },
      },
    });

    const result = await getTeam(admin, team.id);

    expect(result.members.map(member => member.id)).toEqual([id(4), id(3), id(1), id(2)]);
  });
});

describe('listTeams (PostgreSQL)', () => {
  it('matches _ and % literally in search', async () => {
    const manager = await createUser('manager@trinity.com', 'manager');
    for (const name of ['Team_A', 'TeamBA', 'Sales']) {
      await prisma.team.create({ data: { name, managerId: manager.id } });
    }

    const underscore = await listTeams(admin, { page: 1, limit: 20, search: 'm_' });
    expect(underscore.data.map(team => team.name)).toEqual(['Team_A']);

    const percent = await listTeams(admin, { page: 1, limit: 20, search: '%' });
    expect(percent.data).toEqual([]);
    expect(percent.meta.total).toBe(0);
  });
});

describe('team members (PostgreSQL)', () => {
  it('adds a member once, however many times it is called', async () => {
    const manager = await createUser('manager@trinity.com', 'manager');
    const employee = await createUser('employee@trinity.com', 'employee');
    const team = await prisma.team.create({ data: { name: 'Team A', managerId: manager.id } });

    await addTeamMember(admin, team.id, employee.id);
    await addTeamMember(admin, team.id, employee.id);

    expect(await prisma.teamMember.count({ where: { teamId: team.id } })).toBe(1);
  });

  it('removes the membership but keeps the user', async () => {
    const manager = await createUser('manager@trinity.com', 'manager');
    const employee = await createUser('employee@trinity.com', 'employee');
    const team = await prisma.team.create({
      data: { name: 'Team A', managerId: manager.id, members: { create: { userId: employee.id } } },
    });

    await removeTeamMember(admin, team.id, employee.id);

    expect(await prisma.teamMember.count({ where: { teamId: team.id } })).toBe(0);
    expect(await prisma.user.findUnique({ where: { id: employee.id } })).not.toBeNull();
  });

  it('removes an anonymized member from a team and keeps the anonymized account', async () => {
    const manager = await createUser('manager@trinity.com', 'manager');
    const gone = await prisma.user.create({
      data: { firstName: 'Utilisateur', lastName: 'supprimé', email: 'deleted-1@trinity.invalid', deletedAt: new Date() },
    });
    const team = await prisma.team.create({
      data: { name: 'Team A', managerId: manager.id, members: { create: { userId: gone.id } } },
    });
    const caller = { id: manager.id, role: 'manager' as const };

    await removeTeamMember(caller, team.id, gone.id);

    expect(await prisma.teamMember.count({ where: { teamId: team.id } })).toBe(0);
    expect(await prisma.user.findUnique({ where: { id: gone.id } })).not.toBeNull();
  });

  it('still refuses to add an anonymized account (404)', async () => {
    const manager = await createUser('manager@trinity.com', 'manager');
    const gone = await prisma.user.create({
      data: { firstName: 'Utilisateur', lastName: 'supprimé', email: 'deleted-1@trinity.invalid', deletedAt: new Date() },
    });
    const team = await prisma.team.create({ data: { name: 'Team A', managerId: manager.id } });

    await expect(addTeamMember(admin, team.id, gone.id)).rejects.toMatchObject({ status: 404 });
    expect(await prisma.teamMember.count({ where: { teamId: team.id } })).toBe(0);
  });

  it('never adds the admin account to a team', async () => {
    const manager = await createUser('manager@trinity.com', 'manager');
    const root = await createUser('root@trinity.com', 'admin');
    const team = await prisma.team.create({ data: { name: 'Team A', managerId: manager.id } });
    const caller = { id: manager.id, role: 'manager' as const };

    await expect(addTeamMember(caller, team.id, root.id)).rejects.toMatchObject({ status: 400 });
    expect(await prisma.teamMember.count({ where: { teamId: team.id } })).toBe(0);
  });
});

describe('getTeamSummary (PostgreSQL)', () => {
  const options = { now: new Date('2026-11-04T12:00:00Z'), anomalyThresholdHours: 14, timezone: 'Europe/Paris' };
  const query = { from: '2026-10-05', to: '2026-10-11' };

  it('averages only the clocks of the members, inside the local days of the period', async () => {
    const manager = await createUser('manager@trinity.com', 'manager');
    const camille = await prisma.user.create({
      // Created before the period, so every complete week counts
      data: { firstName: 'Camille', lastName: 'Durand', email: 'camille@trinity.com', createdAt: new Date('2026-09-01T00:00:00Z') },
    });
    const bruno = await prisma.user.create({
      data: { firstName: 'Bruno', lastName: 'Martin', email: 'bruno@trinity.com', createdAt: new Date('2026-09-01T00:00:00Z') },
    });
    const outsider = await createUser('outsider@trinity.com', 'employee');
    const team = await prisma.team.create({
      data: {
        name: 'Team A',
        managerId: manager.id,
        members: { create: [{ userId: bruno.id }, { userId: camille.id }] },
      },
    });
    const clock = (userId: string, clockIn: string, clockOut: string) =>
      ({ userId, clockIn: new Date(clockIn), clockOut: new Date(clockOut) });
    await prisma.clock.createMany({
      data: [
        clock(camille.id, '2026-10-05T07:00:00Z', '2026-10-05T15:00:00Z'), // 480
        clock(camille.id, '2026-10-06T07:00:00Z', '2026-10-06T14:00:00Z'), // 420
        clock(bruno.id, '2026-10-07T07:00:00Z', '2026-10-07T13:00:00Z'), // 360
        // Sunday 4 October 23:30 in Paris: before from, outside the period
        clock(bruno.id, '2026-10-04T21:30:00Z', '2026-10-04T23:30:00Z'),
        clock(outsider.id, '2026-10-05T07:00:00Z', '2026-10-05T17:00:00Z'),
      ],
    });

    const summary = await getTeamSummary(manager, team.id, query, options);

    expect(summary).toEqual({
      teamId: team.id,
      ...query,
      averageDailyMinutes: 420, // 1260 / 3 days
      averageWeeklyMinutes: 630, // 1260 / 2 weeks
      members: [
        { userId: camille.id, firstName: 'Camille', lastName: 'Durand', averageDailyMinutes: 450, averageWeeklyMinutes: 900, daysWithoutBreak: 0 },
        { userId: bruno.id, firstName: 'Bruno', lastName: 'Martin', averageDailyMinutes: 360, averageWeeklyMinutes: 360, daysWithoutBreak: 0 },
      ],
    });
  });

  it('refuses a manager demoted to employee, with a 403', async () => {
    const manager = await createUser('manager@trinity.com', 'manager');
    const team = await prisma.team.create({ data: { name: 'Team A', managerId: manager.id } });

    const err = await getTeamSummary({ id: manager.id, role: 'employee' }, team.id, query, options).catch(e => e);
    expect(err).toMatchObject({ status: 403, code: 'FORBIDDEN' });
  });

  it('answers 404 for an unknown team', async () => {
    const err = await getTeamSummary(admin, 'c0ffee00-0000-4000-8000-000000000001', query, options).catch(e => e);
    expect(err).toMatchObject({ status: 404, code: 'NOT_FOUND' });
  });
});

describe('listTeamSessions (PostgreSQL)', () => {
  const options = { now: new Date('2026-11-04T12:00:00Z'), anomalyThresholdHours: 14, timezone: 'Europe/Paris' };

  it('lists the anomalies of the current members only', async () => {
    const manager = await createUser('manager@trinity.com', 'manager');
    const member = await createUser('member@trinity.com', 'employee');
    const outsider = await createUser('outsider@trinity.com', 'employee');
    const team = await prisma.team.create({
      data: { name: 'Team A', managerId: manager.id, members: { create: { userId: member.id } } },
    });
    // A 20 h session never corrected, a normal one, and an outsider's forgotten clock-out
    const [anomaly] = await Promise.all([
      prisma.clock.create({
        data: { userId: member.id, clockIn: new Date('2026-11-02T07:00:00Z'), clockOut: new Date('2026-11-03T03:00:00Z') },
      }),
      prisma.clock.create({
        data: { userId: member.id, clockIn: new Date('2026-11-03T07:00:00Z'), clockOut: new Date('2026-11-03T15:00:00Z') },
      }),
      prisma.clock.create({ data: { userId: outsider.id, clockIn: new Date('2026-11-01T07:00:00Z') } }),
    ]);

    const result = await listTeamSessions(
      { id: manager.id, role: 'manager' },
      team.id,
      { status: 'anomaly', page: 1, limit: 20 },
      options
    );

    expect(result.meta.total).toBe(1);
    expect(result.data).toEqual([
      expect.objectContaining({
        id: anomaly.id,
        status: 'anomaly',
        user: { id: member.id, firstName: 'Test', lastName: 'employee' },
      }),
    ]);
  });
});

// Run side by side several times: whichever passes first, the other one sees its result
describe('anonymization against team writes (PostgreSQL)', () => {
  const ROUNDS = 10;

  it('never leaves an anonymized account as a team member', async () => {
    const manager = await createUser('manager@trinity.com', 'manager');
    const team = await prisma.team.create({ data: { name: 'Support', managerId: manager.id } });

    for (let round = 0; round < ROUNDS; round++) {
      const employee = await createUser(`employee-${round}@trinity.com`, 'employee');
      await Promise.allSettled([
        addTeamMember(admin, team.id, employee.id),
        anonymizeUser(admin, employee.id),
      ]);

      expect(await prisma.user.findUniqueOrThrow({ where: { id: employee.id } })).toMatchObject({
        deletedAt: expect.any(Date),
      });
      expect(await prisma.teamMember.count({ where: { userId: employee.id } })).toBe(0);
    }
  });

  it('never gives a team to an anonymized manager', async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const manager = await createUser(`manager-${round}@trinity.com`, 'manager');
      const results = await Promise.allSettled([
        createTeam(admin, { name: `Team ${round}`, managerId: manager.id }),
        anonymizeUser(admin, manager.id),
      ]);

      // Exactly one wins: the team (anonymization refused, 409) or the anonymization (team refused, 400)
      expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
      const anonymized = (await prisma.user.findUniqueOrThrow({ where: { id: manager.id } })).deletedAt !== null;
      expect(await prisma.team.count({ where: { managerId: manager.id } })).toBe(anonymized ? 0 : 1);
    }
  });
});
