import { Prisma } from '@prisma/client';
import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest';
import prisma from '../../../src/lib/prisma';
import { createTeam, listTeams, getTeam, updateTeam, deleteTeam, addTeamMember, removeTeamMember } from '../../../src/services/team.service';
import { isTeamManager, type Caller } from '../../../src/services/scope.service';

vi.mock('../../../src/lib/prisma', () => {
  const client = {
    user: { findUnique: vi.fn() },
    team: { create: vi.fn(), findMany: vi.fn(), count: vi.fn(), findUnique: vi.fn(), update: vi.fn(), delete: vi.fn() },
    teamMember: { upsert: vi.fn(), deleteMany: vi.fn() },
    // Lock taken inside the writes: an active manager by default
    $queryRaw: vi.fn(async () => [{ role: 'manager' }]),
    $transaction: vi.fn(),
  };
  // The transaction runs its callback on the same mocked client
  client.$transaction.mockImplementation((fn: (tx: typeof client) => unknown) => fn(client));
  return { default: client };
});
vi.mock('../../../src/services/scope.service', () => ({ isTeamManager: vi.fn() }));

const findUserMock = prisma.user.findUnique as unknown as Mock;
const createTeamMock = prisma.team.create as unknown as Mock;
const findManyMock = prisma.team.findMany as unknown as Mock;
const findTeamMock = prisma.team.findUnique as unknown as Mock;
const isTeamManagerMock = isTeamManager as unknown as Mock;
const updateTeamMock = prisma.team.update as unknown as Mock;
const deleteTeamMock = prisma.team.delete as unknown as Mock;
const countMock = prisma.team.count as unknown as Mock;
const employee: Caller = { id: 'employee-id', role: 'employee' };
const upsertMemberMock = prisma.teamMember.upsert as unknown as Mock;
const deleteMembersMock = prisma.teamMember.deleteMany as unknown as Mock;

const admin: Caller = { id: 'admin-id', role: 'admin' };
const manager: Caller = { id: 'manager-id', role: 'manager' };

const queryRawMock = prisma.$queryRaw as unknown as Mock;

const createdManagerId = () => createTeamMock.mock.lastCall![0].data.managerId;

// Prisma error ...
const uniqueViolation = (column: string) =>
  new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: 'test',
    meta: { target: [column] },
  });

// Prisma error when the row to update or delete is gone (deleted by a concurrent request)
const recordNotFound = () =>
  new Prisma.PrismaClientKnownRequestError('Record to update or delete not found', {
    code: 'P2025',
    clientVersion: 'test',
  });

const dbTeam = {
  id: 'team-id',
  name: 'Team A',
  description: null,
  createdAt: new Date('2026-10-30T08:00:00Z'),
  updatedAt: new Date('2026-10-30T08:00:00Z'),
  manager: { id: 'manager-id', firstName: 'Nadia', lastName: 'Benali' },
  members: [],
};

beforeEach(() => {
  vi.clearAllMocks();

  findUserMock.mockResolvedValue({ role: 'manager', deletedAt: null });
  // Lock inside the writes: an active manager by default
  queryRawMock.mockResolvedValue([{ role: 'manager' }]);
  createTeamMock.mockResolvedValue(dbTeam);
});

describe('createTeam: managerId', () => {
  it('defaults to the creator when a manager sends none', async () => {
    await createTeam(manager, { name: 'Team A' });
    expect(createdManagerId()).toBe('manager-id');
  });

  it('keeps the managerId sent by the admin', async () => {
    await createTeam(admin, { name: 'Team A', managerId: 'other-manager-id' });
    expect(createdManagerId()).toBe('other-manager-id');
  });

  it('answers 400 when the admin sends no managerId, before touching the database', async () => {
    await expect(createTeam(admin, { name: 'Team A' })).rejects.toMatchObject({
      status: 400,
      code: 'VALIDATION_ERROR',
    });
    expect(createTeamMock).not.toHaveBeenCalled();
  });

  it('answers 409 when the name is already taken by another team', async () => {
    createTeamMock.mockRejectedValueOnce(uniqueViolation('name'));

    await expect(createTeam(manager, { name: 'Team A' })).rejects.toMatchObject({
      status: 409,
      code: 'CONFLICT',
    });
  });

  it('answers 400 when its an unknown managerId', async () => {
    queryRawMock.mockResolvedValueOnce([]);

    await expect(
      createTeam(admin, { name: 'Team A', managerId: 'unknownId' }),
    ).rejects.toMatchObject({
      status: 400,
      code: 'VALIDATION_ERROR',
    });
    // rejected before the write
    expect(createTeamMock).not.toHaveBeenCalled();
  });

  it('answers 400 for a deleted account', async () => {
    // deleted_at IS NULL in the lock: an anonymized account gives no row
    queryRawMock.mockResolvedValueOnce([]);

    await expect(
      createTeam(admin, { name: 'Team A', managerId: 'deleted-manager-id' }),
    ).rejects.toMatchObject({
      status: 400,
      code: 'VALIDATION_ERROR',
    });

    expect(createTeamMock).not.toHaveBeenCalled();
  });

  it('answers 400 when managerId is not a manager', async () => {
    queryRawMock.mockResolvedValueOnce([{ role: 'employee' }]);

    await expect(
      createTeam(admin, { name: 'Team A', managerId: 'employee-id' }),
    ).rejects.toMatchObject({ status: 400, code: 'VALIDATION_ERROR' });

    expect(createTeamMock).not.toHaveBeenCalled();
  });

  it('returns members as plain users, as in the contract', async () => {
    createTeamMock.mockResolvedValue({
      ...dbTeam,
      members: [{ user: { id: 'u1', firstName: 'Camille', lastName: 'Durand' } }],
    });
    const team = await createTeam(manager, { name: 'Team A' });
    expect(team.members).toEqual([{ id: 'u1', firstName: 'Camille', lastName: 'Durand' }]);
  });

  it('passes description null to the database, as PUT does', async () => {
    await createTeam(manager, { name: 'Team A', description: null });
    expect(createTeamMock.mock.lastCall![0].data.description).toBeNull();
  });
});

describe('listTeams', () => {
  const dbListTeam = {
    id: 'team-id', name: 'Team A', description: null,
    createdAt: new Date('2026-10-30T08:00:00Z'), updatedAt: new Date('2026-10-30T08:00:00Z'),
    manager: { id: 'manager-id', firstName: 'Nadia', lastName: 'Benali' },
    _count: { members: 3 },
  };

  // where passed to findMany on the last call
  const listWhere = () => findManyMock.mock.lastCall![0].where;

  beforeEach(() => {
    findManyMock.mockResolvedValue([dbListTeam]);
    countMock.mockResolvedValue(1);
  });

  it('only returns the teams of an employee', async () => {
    await listTeams(employee, { page: 1, limit: 20 });
    expect(listWhere()).toEqual({ members: { some: { userId: 'employee-id' } } });
  });

  it('does not filter for a manager or the admin', async () => {
    await listTeams(manager, { page: 1, limit: 20 });
    expect(listWhere()).toEqual({});
    await listTeams(admin, { page: 1, limit: 20 });
    expect(listWhere()).toEqual({});
  });

  it('searches the name, case-insensitive, combined with the employee filter', async () => {
    await listTeams(employee, { page: 1, limit: 20, search: 'sup' });
    expect(listWhere()).toEqual({
      members: { some: { userId: 'employee-id' } },
      name: { contains: 'sup', mode: 'insensitive' },
    });
  });

  it('matches %, _ and \\ literally in search', async () => {
    await listTeams(admin, { page: 1, limit: 20, search: '50%_a\\b' });
    expect(listWhere().name).toEqual({ contains: '50\\%\\_a\\\\b', mode: 'insensitive' });
  });

  it('counts with the same filter as the page', async () => {
    await listTeams(employee, { page: 1, limit: 20, search: 'sup' });
    expect(countMock.mock.lastCall![0].where).toEqual(listWhere());
  });

  it('skips the previous pages', async () => {
    await listTeams(admin, { page: 3, limit: 10 });
    expect(findManyMock.mock.lastCall![0]).toMatchObject({ skip: 20, take: 10 });
  });

  it('returns data with memberCount and the pagination meta', async () => {
    const result = await listTeams(admin, { page: 1, limit: 20 });
    expect(result.meta).toEqual({ page: 1, limit: 20, total: 1 });
    expect(result.data[0]).toMatchObject({ id: 'team-id', memberCount: 3 });
    expect(result.data[0]).not.toHaveProperty('_count');
  });
});

describe('getTeam', () => {
  // Team with one member, as Prisma returns it with teamSelect
  const dbTeamWithMember = {
    ...dbTeam,
    members: [{ user: { id: 'employee-id', firstName: 'Camille', lastName: 'Durand' } }],
  };

  beforeEach(() => {
    findTeamMock.mockResolvedValue(dbTeamWithMember);
  });

  it('looks the team up by its id with the full select', async () => {
    await getTeam(admin, 'team-id');
    expect(findTeamMock.mock.lastCall![0].where).toEqual({ id: 'team-id' });
  });

  it('sorts the members by last name, first name, then id (stable order)', async () => {
    await getTeam(admin, 'team-id');
    expect(findTeamMock.mock.lastCall![0].select.members.orderBy).toEqual([
      { user: { lastName: 'asc' } },
      { user: { firstName: 'asc' } },
      { userId: 'asc' },
    ]);
  });

  it('answers 404 when the team does not exist, whatever the role', async () => {
    findTeamMock.mockResolvedValue(null);
    await expect(getTeam(employee, 'missing-id')).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
  });

  it('returns the team to a member employee, in the contract format', async () => {
    const team = await getTeam(employee, 'team-id');
    expect(team.members).toEqual([{ id: 'employee-id', firstName: 'Camille', lastName: 'Durand' }]);
  });

  it('answers 403 to an employee who is not a member', async () => {
    const outsider: Caller = { id: 'outsider-id', role: 'employee' };
    await expect(getTeam(outsider, 'team-id')).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });
  });

  it('lets any manager read the team, even one who does not manage it', async () => {
    const otherManager: Caller = { id: 'other-manager-id', role: 'manager' };
    await expect(getTeam(otherManager, 'team-id')).resolves.toMatchObject({ id: 'team-id' });
  });

  it('lets the admin read any team', async () => {
    await expect(getTeam(admin, 'team-id')).resolves.toMatchObject({ id: 'team-id' });
  });
});

describe('updateTeam', () => {
  const input = { name: 'Team B', description: null, managerId: 'new-manager-id', breakMinutes: null };

  beforeEach(() => {
    findTeamMock.mockResolvedValue({ id: 'team-id' });
    isTeamManagerMock.mockResolvedValue(true);
    updateTeamMock.mockResolvedValue({ ...dbTeam, name: 'Team B' });
  });

  it('answers 404 when the team does not exist, before checking rights', async () => {
    findTeamMock.mockResolvedValue(null);
    await expect(updateTeam(manager, 'missing-id', input)).rejects.toMatchObject({ status: 404 });
    expect(isTeamManagerMock).not.toHaveBeenCalled();
  });

  it('answers 403 to a manager of another team, without writing', async () => {
    isTeamManagerMock.mockResolvedValue(false);
    await expect(updateTeam(manager, 'team-id', input)).rejects.toMatchObject({ status: 403 });
    expect(updateTeamMock).not.toHaveBeenCalled();
  });

  it('checks rights before the new manager (no probing of manager ids)', async () => {
    isTeamManagerMock.mockResolvedValue(false);
    await expect(updateTeam(manager, 'team-id', input)).rejects.toMatchObject({ status: 403 });
    expect(queryRawMock).not.toHaveBeenCalled();
  });

  it('answers 400 when the new manager is not an active manager', async () => {
    queryRawMock.mockResolvedValue([{ role: 'employee' }]);
    await expect(updateTeam(admin, 'team-id', input)).rejects.toMatchObject({ status: 400 });
    expect(updateTeamMock).not.toHaveBeenCalled();
  });

  it('lets the admin reassign a team to another manager', async () => {
    await updateTeam(admin, 'team-id', input);
    expect(updateTeamMock.mock.lastCall![0]).toMatchObject({
      where: { id: 'team-id' },
      data: { managerId: 'new-manager-id' },
    });
  });

  it('answers 409 when the new name is taken', async () => {
    updateTeamMock.mockRejectedValue(uniqueViolation('name'));
    await expect(updateTeam(manager, 'team-id', input)).rejects.toMatchObject({ status: 409 });
  });

  it('answers 404 when the team is deleted between the check and the update', async () => {
    updateTeamMock.mockRejectedValue(recordNotFound());
    await expect(updateTeam(manager, 'team-id', input)).rejects.toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
    });
  });

  it('rethrows any other database error unchanged', async () => {
    const error = new Error('connection lost');
    updateTeamMock.mockRejectedValue(error);
    await expect(updateTeam(manager, 'team-id', input)).rejects.toBe(error);
  });

  it('returns the updated team in the contract format', async () => {
    const team = await updateTeam(manager, 'team-id', input);
    expect(team).toMatchObject({ name: 'Team B', members: [] });
  });
});

describe('deleteTeam', () => {
  beforeEach(() => {
    findTeamMock.mockResolvedValue({ id: 'team-id' });
    isTeamManagerMock.mockResolvedValue(true);
    deleteTeamMock.mockResolvedValue({});
  });

  it('deletes the team when the caller manages it', async () => {
    await deleteTeam(manager, 'team-id');
    expect(deleteTeamMock).toHaveBeenCalledWith({ where: { id: 'team-id' } });
  });

  it('answers 404 when the team does not exist', async () => {
    findTeamMock.mockResolvedValue(null);
    await expect(deleteTeam(manager, 'missing-id')).rejects.toMatchObject({ status: 404 });
    expect(deleteTeamMock).not.toHaveBeenCalled();
  });

  it('answers 403 to a manager of another team, without deleting', async () => {
    isTeamManagerMock.mockResolvedValue(false);
    await expect(deleteTeam(manager, 'team-id')).rejects.toMatchObject({ status: 403 });
    expect(deleteTeamMock).not.toHaveBeenCalled();
  });

  it('answers 404 when the team is deleted between the check and the delete', async () => {
    deleteTeamMock.mockRejectedValue(recordNotFound());
    await expect(deleteTeam(manager, 'team-id')).rejects.toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
    });
  });

  it('rethrows any other database error unchanged', async () => {
    const error = new Error('connection lost');
    deleteTeamMock.mockRejectedValue(error);
    await expect(deleteTeam(manager, 'team-id')).rejects.toBe(error);
  });
});

describe('addTeamMember', () => {
  beforeEach(() => {
    findTeamMock.mockResolvedValue({ id: 'team-id' });
    isTeamManagerMock.mockResolvedValue(true);
    queryRawMock.mockResolvedValue([{ role: 'employee' }]);
    upsertMemberMock.mockResolvedValue({});
  });

  it('upserts the membership on the composite key, without changing an existing one', async () => {
    await addTeamMember(manager, 'team-id', 'user-id');
    expect(upsertMemberMock).toHaveBeenCalledWith({
      where: { teamId_userId: { teamId: 'team-id', userId: 'user-id' } },
      create: { teamId: 'team-id', userId: 'user-id' },
      update: {},
    });
  });

  it('answers 404 when the team does not exist', async () => {
    findTeamMock.mockResolvedValue(null);
    await expect(addTeamMember(manager, 'missing-id', 'user-id')).rejects.toMatchObject({ status: 404 });
    expect(upsertMemberMock).not.toHaveBeenCalled();
  });

  it('answers 403 to a manager of another team, before looking the user up', async () => {
    isTeamManagerMock.mockResolvedValue(false);
    await expect(addTeamMember(manager, 'team-id', 'user-id')).rejects.toMatchObject({ status: 403 });
    expect(queryRawMock).not.toHaveBeenCalled();
  });

  it('answers 404 when the user does not exist', async () => {
    queryRawMock.mockResolvedValue([]);
    await expect(addTeamMember(manager, 'team-id', 'missing-id')).rejects.toMatchObject({ status: 404 });
    expect(upsertMemberMock).not.toHaveBeenCalled();
  });

  it('answers 404 for an anonymized user', async () => {
    queryRawMock.mockResolvedValue([]);
    await expect(addTeamMember(manager, 'team-id', 'user-id')).rejects.toMatchObject({ status: 404 });
  });

  it.each([
    ['a manager', manager],
    ['the admin', admin],
  ])('refuses the admin account as a member, even when %s adds it (400)', async (_label, actor) => {
    // A member admin would give the team manager rights over the admin account
    queryRawMock.mockResolvedValue([{ role: 'admin' }]);

    await expect(addTeamMember(actor, 'team-id', 'admin-id')).rejects.toMatchObject({
      status: 400,
      code: 'VALIDATION_ERROR',
      details: [{ field: 'userId', issue: 'invalid' }],
    });
    expect(upsertMemberMock).not.toHaveBeenCalled();
  });

  it('accepts a manager as a member of another team', async () => {
    queryRawMock.mockResolvedValue([{ role: 'manager' }]);
    await addTeamMember(manager, 'team-id', 'other-manager-id');
    expect(upsertMemberMock).toHaveBeenCalled();
  });
});

describe('removeTeamMember', () => {
  beforeEach(() => {
    findTeamMock.mockResolvedValue({ id: 'team-id' });
    isTeamManagerMock.mockResolvedValue(true);
    findUserMock.mockResolvedValue({ role: 'employee', deletedAt: null });
    deleteMembersMock.mockResolvedValue({ count: 1 });
  });

  it('deletes only the membership row', async () => {
    await removeTeamMember(manager, 'team-id', 'user-id');
    expect(deleteMembersMock).toHaveBeenCalledWith({ where: { teamId: 'team-id', userId: 'user-id' } });
  });

  it('removes an anonymized member, whose account still exists in the database', async () => {
    // KAN-23 is not done yet: nothing removes the memberships of an anonymized account
    findUserMock.mockResolvedValue({ id: 'gone-id', role: 'employee', deletedAt: new Date() });

    await expect(removeTeamMember(manager, 'team-id', 'gone-id')).resolves.toBeUndefined();
    expect(deleteMembersMock).toHaveBeenCalledWith({ where: { teamId: 'team-id', userId: 'gone-id' } });
  });

  it('still removes an admin added before the rule existed', async () => {
    findUserMock.mockResolvedValue({ role: 'admin', deletedAt: null });
    await removeTeamMember(manager, 'team-id', 'admin-id');
    expect(deleteMembersMock).toHaveBeenCalledWith({ where: { teamId: 'team-id', userId: 'admin-id' } });
  });

  it('does not fail when the user is not a member', async () => {
    deleteMembersMock.mockResolvedValue({ count: 0 });
    await expect(removeTeamMember(manager, 'team-id', 'user-id')).resolves.toBeUndefined();
  });

  it('answers 403 to a manager of another team, without deleting', async () => {
    isTeamManagerMock.mockResolvedValue(false);
    await expect(removeTeamMember(manager, 'team-id', 'user-id')).rejects.toMatchObject({ status: 403 });
    expect(deleteMembersMock).not.toHaveBeenCalled();
  });

  it('answers 404 when the user does not exist', async () => {
    findUserMock.mockResolvedValue(null);
    await expect(removeTeamMember(manager, 'team-id', 'missing-id')).rejects.toMatchObject({ status: 404 });
  });
});

describe('team writes: account checked under a lock', () => {
  beforeEach(() => {
    findTeamMock.mockResolvedValue({ id: 'team-id' });
    isTeamManagerMock.mockResolvedValue(true);
    createTeamMock.mockResolvedValue(dbTeam);
    updateTeamMock.mockResolvedValue(dbTeam);
  });

  it('locks the manager FOR SHARE before creating the team', async () => {
    await createTeam(admin, { name: 'Support', managerId: 'manager-id' });

    const [sql, ...params] = queryRawMock.mock.calls[0];
    expect(sql.join('?')).toMatch(/deleted_at IS NULL FOR SHARE/);
    expect(params).toEqual(['manager-id']);
    expect(queryRawMock.mock.invocationCallOrder[0]).toBeLessThan(createTeamMock.mock.invocationCallOrder[0]);
  });

  it.each([
    ['anonymized', []],
    ['demoted', [{ role: 'employee' }]],
  ])('answers 400 when the manager is %s', async (_case, rows) => {
    queryRawMock.mockResolvedValueOnce(rows);

    await expect(createTeam(admin, { name: 'Support', managerId: 'manager-id' })).rejects.toMatchObject({
      status: 400,
      details: [{ field: 'managerId', issue: 'invalid' }],
    });
    expect(createTeamMock).not.toHaveBeenCalled();
  });

  it('answers 400 when the new manager of an updated team is anonymized', async () => {
    queryRawMock.mockResolvedValueOnce([]);

    await expect(
      updateTeam(admin, 'team-id', { name: 'Support', description: null, managerId: 'manager-id', breakMinutes: null })
    ).rejects.toMatchObject({ status: 400 });
    expect(updateTeamMock).not.toHaveBeenCalled();
  });

  it('answers 404 when the new member is anonymized', async () => {
    queryRawMock.mockResolvedValueOnce([]);

    await expect(addTeamMember(admin, 'team-id', 'employee-id')).rejects.toMatchObject({ status: 404 });
    expect(upsertMemberMock).not.toHaveBeenCalled();
  });
});
