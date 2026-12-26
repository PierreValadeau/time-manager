import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach, type Mock } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Prisma } from '@prisma/client';
import app from '../../../src/app';
import prisma from '../../../src/lib/prisma';
import { ACCESS_TOKEN_COOKIE, signAccessToken } from '../../../src/lib/jwt';

// with only the database mocked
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

const findUserMock = prisma.user.findUnique as unknown as Mock;
const queryRawMock = prisma.$queryRaw as unknown as Mock;
const createTeamMock = prisma.team.create as unknown as Mock;
const findTeamsMock = prisma.team.findMany as unknown as Mock;
const findTeamMock = prisma.team.findUnique as unknown as Mock;
const countTeamsMock = prisma.team.count as unknown as Mock;
const updateTeamMock = prisma.team.update as unknown as Mock;
const deleteTeamMock = prisma.team.delete as unknown as Mock;
const upsertMemberMock = prisma.teamMember.upsert as unknown as Mock;
const deleteMembersMock = prisma.teamMember.deleteMany as unknown as Mock;

const SECRET = 'test-secret-that-is-at-least-32-characters';
// Zod expects a real UUID v4 for managerId
const OTHER_MANAGER_ID = '3f1c2b9e-8a4d-4c6e-9b2a-1d5e7f8a9b0c';
const body = { name: 'Team A' };

const dbTeam = {
  id: 'team-id',
  name: 'Team A',
  description: null,
  createdAt: new Date('2026-10-30T08:00:00Z'),
  updatedAt: new Date('2026-10-30T08:00:00Z'),
  manager: { id: 'manager-id', firstName: 'Nadia', lastName: 'Benali' },
  members: [],
};

// A row as findMany returns it with teamListSelect: _count instead of members
const dbListTeam = {
  id: 'team-id',
  name: 'Team A',
  description: null,
  createdAt: new Date('2026-10-30T08:00:00Z'),
  updatedAt: new Date('2026-10-30T08:00:00Z'),
  manager: { id: 'manager-id', firstName: 'Nadia', lastName: 'Benali' },
  _count: { members: 3 },
};

const MEMBER_ID = 'b1e2c3d4-0000-4000-8000-000000000002';

const memberRequest = async (
  method: 'PUT' | 'DELETE',
  role: 'employee' | 'manager' | 'admin' | null,
  userId = MEMBER_ID,
  teamId = TEAM_ID,
) => {
  const headers: Record<string, string> = {};
  if (role) {
    headers.cookie = `${ACCESS_TOKEN_COOKIE}=${signAccessToken({ id: `${role}-id`, role })}`;
  }
  const res = await fetch(`${baseUrl}/api/v1/teams/${teamId}/members/${userId}`, { method, headers });
  // 204 has no body; errors are JSON
  return { status: res.status, text: await res.text() };
};

let server: Server;
let baseUrl: string;

beforeAll(() => {
  server = app.listen(0);
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.close();
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('JWT_SECRET', SECRET);
  findUserMock.mockResolvedValue({ role: 'manager', deletedAt: null });
  // Lock inside the writes: an active manager by default
  queryRawMock.mockResolvedValue([{ role: 'manager' }]);
  createTeamMock.mockResolvedValue(dbTeam);
  findTeamsMock.mockResolvedValue([dbListTeam]);
  countTeamsMock.mockResolvedValue(1);
  findTeamMock.mockResolvedValue(dbTeam);
  updateTeamMock.mockResolvedValue(dbTeam);
  deleteTeamMock.mockResolvedValue(dbTeam);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

// POST /api/v1/teams as the given role (or without session)
const postTeam = async (role: 'employee' | 'manager' | 'admin' | null, payload: unknown = body) => {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (role) {
    headers.cookie = `${ACCESS_TOKEN_COOKIE}=${signAccessToken({ id: `${role}-id`, role })}`;
  }
  const res = await fetch(`${baseUrl}/api/v1/teams`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  return { status: res.status, body: await res.json() };
};

const getTeams = async (role: 'employee' | 'manager' | 'admin' | null, query = '') => {
  const headers: Record<string, string> = {};
  if (role) {
    headers.cookie = `${ACCESS_TOKEN_COOKIE}=${signAccessToken({ id: `${role}-id`, role })}`;
  }
  const res = await fetch(`${baseUrl}/api/v1/teams${query}`, { headers });
  return { status: res.status, body: await res.json() };
};

const putTeam = async (role: 'employee' | 'manager' | 'admin' | null, payload: unknown, id = TEAM_ID) => {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (role) {
    headers.cookie = `${ACCESS_TOKEN_COOKIE}=${signAccessToken({ id: `${role}-id`, role })}`;
  }
  const res = await fetch(`${baseUrl}/api/v1/teams/${id}`, { method: 'PUT', headers, body: JSON.stringify(payload) });
  return { status: res.status, body: await res.json() };
};

const deleteTeamById = async (role: 'employee' | 'manager' | 'admin' | null, id = TEAM_ID) => {
  const headers: Record<string, string> = {};
  if (role) {
    headers.cookie = `${ACCESS_TOKEN_COOKIE}=${signAccessToken({ id: `${role}-id`, role })}`;
  }
  const res = await fetch(`${baseUrl}/api/v1/teams/${id}`, { method: 'DELETE', headers });
  // A 204 has no body: reading it as JSON would throw
  return { status: res.status, text: await res.text() };
};

describe('POST /api/v1/teams: access', () => {
  it('answers 401 without session', async () => {
    const res = await postTeam(null);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
    expect(createTeamMock).not.toHaveBeenCalled();
  });

  it('answers 403 to an employee', async () => {
    const res = await postTeam('employee');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
    expect(createTeamMock).not.toHaveBeenCalled();
  });

  it('checks the role before the body (403, not 400, for an employee with an invalid body)', async () => {
    expect((await postTeam('employee', {})).status).toBe(403);
  });
});

describe('POST /api/v1/teams: validation', () => {
  it('answers 400 when the name is missing', async () => {
    const res = await postTeam('manager', {});
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({
      code: 'VALIDATION_ERROR',
      details: [expect.objectContaining({ field: 'name' })],
    });
    expect(createTeamMock).not.toHaveBeenCalled();
  });

  it('answers 400 when managerId is not a UUID', async () => {
    const res = await postTeam('admin', { ...body, managerId: 'not-a-uuid' });
    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual([expect.objectContaining({ field: 'managerId' })]);
  });

  it('answers 400 when the admin sends no managerId', async () => {
    const res = await postTeam('admin');
    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual([expect.objectContaining({ field: 'managerId' })]);
    expect(createTeamMock).not.toHaveBeenCalled();
  });

  it('answers 400 when managerId is not an active manager', async () => {
    queryRawMock.mockResolvedValue([{ role: 'employee' }]);
    const res = await postTeam('admin', { ...body, managerId: OTHER_MANAGER_ID });
    expect(res.status).toBe(400);
    expect(createTeamMock).not.toHaveBeenCalled();
  });
});

describe('POST /api/v1/teams: creation', () => {
  it('lets a manager create a team they manage (201)', async () => {
    const res = await postTeam('manager');

    expect(res.status).toBe(201);
    expect(res.body).toEqual({
        id: 'team-id',
        name: 'Team A',
        description: null,
        manager: { id: 'manager-id', firstName: 'Nadia', lastName: 'Benali' },
        members: [],
        createdAt: '2026-10-30T08:00:00.000Z',
        updatedAt: '2026-10-30T08:00:00.000Z',
    });

    expect(createTeamMock.mock.lastCall![0].data).toEqual({ name: 'Team A', managerId: 'manager-id' });
  });

  it('lets the admin create a team for another manager (201)', async () => {
    const res = await postTeam('admin', { ...body, managerId: OTHER_MANAGER_ID });
    expect(res.status).toBe(201);
    expect(createTeamMock.mock.lastCall![0].data.managerId).toBe(OTHER_MANAGER_ID);
  });

  it('trims the name before saving it', async () => {
    await postTeam('manager', { name: '  Team A  ' });
    expect(createTeamMock.mock.lastCall![0].data.name).toBe('Team A');
  });

  it('accepts description null, as PUT does (201)', async () => {
    const res = await postTeam('manager', { name: 'Team A', description: null });
    expect(res.status).toBe(201);
    expect(createTeamMock.mock.lastCall![0].data.description).toBeNull();
  });

  it('answers 409 when the name is already taken', async () => {
    createTeamMock.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: 'test',
        meta: { target: ['name'] },
      }),
    );
    const res = await postTeam('manager');

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONFLICT');
  });
});

// Arguments passed to prisma.team.findMany on the last call
const findManyArgs = () => findTeamsMock.mock.lastCall![0];

describe('GET /api/v1/teams: access', () => {
  it('answers 401 without session', async () => {
    const res = await getTeams(null);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
    expect(findTeamsMock).not.toHaveBeenCalled();
  });

  it('lets an employee list teams, filtered on their memberships (200)', async () => {
    const res = await getTeams('employee');
    expect(res.status).toBe(200);
    expect(findManyArgs().where).toEqual({ members: { some: { userId: 'employee-id' } } });
  });

  it('does not filter for a manager (200)', async () => {
    const res = await getTeams('manager');
    expect(res.status).toBe(200);
    expect(findManyArgs().where).toEqual({});
  });
});

describe('GET /api/v1/teams: response', () => {
  it('answers with the paginated format of the contract', async () => {
    const res = await getTeams('admin');
    expect(res.body).toEqual({
      data: [
        {
          id: 'team-id',
          name: 'Team A',
          description: null,
          manager: { id: 'manager-id', firstName: 'Nadia', lastName: 'Benali' },
          memberCount: 3,
          createdAt: '2026-10-30T08:00:00.000Z',
          updatedAt: '2026-10-30T08:00:00.000Z',
        },
      ],
      meta: { page: 1, limit: 20, total: 1 },
    });
  });
});

describe('GET /api/v1/teams: query', () => {
  it('uses page 1 and limit 20 by default', async () => {
    await getTeams('admin');
    expect(findManyArgs()).toMatchObject({ skip: 0, take: 20 });
  });

  it('turns page and limit into numbers and skips the previous pages', async () => {
    const res = await getTeams('admin', '?page=3&limit=5');
    expect(findManyArgs()).toMatchObject({ skip: 10, take: 5 });
    expect(res.body.meta).toMatchObject({ page: 3, limit: 5 });
  });

  it('searches the name, trimmed and case-insensitive', async () => {
    await getTeams('admin', '?search=%20sup%20');
    expect(findManyArgs().where).toEqual({ name: { contains: 'sup', mode: 'insensitive' } });
  });

  it('escapes % and _ in search, so they are matched literally', async () => {
    // %25 is the URL encoding of %
    await getTeams('admin', '?search=50%25_');
    expect(findManyArgs().where).toEqual({ name: { contains: '50\\%\\_', mode: 'insensitive' } });
  });

  it('answers 400 above the maximum limit of 100', async () => {
    const res = await getTeams('admin', '?limit=500');
    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual([expect.objectContaining({ field: 'limit' })]);
    expect(findTeamsMock).not.toHaveBeenCalled();
  });

  it('answers 400 for page 0', async () => {
    expect((await getTeams('admin', '?page=0')).status).toBe(400);
  });

  it('answers 400 for an empty search', async () => {
    expect((await getTeams('admin', '?search=')).status).toBe(400);
  });
});

const TEAM_ID = 'c0ffee00-0000-4000-8000-000000000001'; // a real UUID v4, as Zod requires

// GET /api/v1/teams/:id as the given role (or without session)
const getTeamById = async (role: 'employee' | 'manager' | 'admin' | null, id = TEAM_ID) => {
  const headers: Record<string, string> = {};
  if (role) {
    headers.cookie = `${ACCESS_TOKEN_COOKIE}=${signAccessToken({ id: `${role}-id`, role })}`;
  }
  const res = await fetch(`${baseUrl}/api/v1/teams/${id}`, { headers });
  return { status: res.status, body: await res.json() };
};

describe('GET /api/v1/teams/:id', () => {
  it('answers 401 without session', async () => {
    expect((await getTeamById(null)).status).toBe(401);
    expect(findTeamMock).not.toHaveBeenCalled();
  });

  it('answers 400 when the id is not a UUID, before touching the database', async () => {
    const res = await getTeamById('admin', 'not-a-uuid');
    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual([expect.objectContaining({ field: 'id' })]);
    expect(findTeamMock).not.toHaveBeenCalled();
  });

  it('answers 404 when the team does not exist', async () => {
    findTeamMock.mockResolvedValue(null);
    const res = await getTeamById('admin');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('answers 403 to an employee who is not a member', async () => {
    const res = await getTeamById('employee');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('answers 200 to a member employee', async () => {
    findTeamMock.mockResolvedValue({
      ...dbTeam,
      members: [{ user: { id: 'employee-id', firstName: 'Camille', lastName: 'Durand' } }],
    });
    expect((await getTeamById('employee')).status).toBe(200);
  });

  it('answers 200 to any manager, with the full team object of the contract', async () => {
    const res = await getTeamById('manager');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      id: 'team-id',
      name: 'Team A',
      description: null,
      manager: { id: 'manager-id', firstName: 'Nadia', lastName: 'Benali' },
      members: [],
      createdAt: '2026-10-30T08:00:00.000Z',
      updatedAt: '2026-10-30T08:00:00.000Z',
    });
  });

  it('looks the team up with the id from the URL', async () => {
    await getTeamById('admin');
    expect(findTeamMock.mock.lastCall![0].where).toEqual({ id: TEAM_ID });
  });
});

describe('PUT /api/v1/teams/:id', () => {
  const update = { name: 'Team B', description: null, managerId: OTHER_MANAGER_ID, breakMinutes: 60 };

  beforeEach(() => {
    findTeamMock.mockResolvedValue({ ...dbTeam, managerId: 'manager-id' });
    updateTeamMock.mockResolvedValue({ ...dbTeam, name: 'Team B' });
  });

  it('answers 403 to an employee, even with an invalid body', async () => {
    expect((await putTeam('employee', {})).status).toBe(403);
  });

  it('answers 400 when a field is missing (PUT sends every field)', async () => {
    const res = await putTeam('manager', { name: 'Team B' });
    expect(res.status).toBe(400);
    expect(updateTeamMock).not.toHaveBeenCalled();
  });

  it('answers 404 when the team does not exist', async () => {
    findTeamMock.mockResolvedValue(null);
    expect((await putTeam('manager', update)).status).toBe(404);
  });

  it('answers 403 to a manager who does not manage the team', async () => {
    findTeamMock.mockResolvedValue({ ...dbTeam, managerId: 'someone-else' });
    expect((await putTeam('manager', update)).status).toBe(403);
    expect(updateTeamMock).not.toHaveBeenCalled();
  });

  it('lets the team manager update it (200)', async () => {
    const res = await putTeam('manager', update);
    expect(res.status).toBe(200);
    expect(res.body.name).toBe('Team B');
  });

  it('lets the admin reassign any team to another manager', async () => {
    findTeamMock.mockResolvedValue({ ...dbTeam, managerId: 'someone-else' });
    const res = await putTeam('admin', update);
    expect(res.status).toBe(200);
    expect(updateTeamMock.mock.lastCall![0].data.managerId).toBe(OTHER_MANAGER_ID);
  });
});

describe('DELETE /api/v1/teams/:id', () => {
  beforeEach(() => {
    findTeamMock.mockResolvedValue({ ...dbTeam, managerId: 'manager-id' });
    deleteTeamMock.mockResolvedValue({});
  });

  it('answers 403 to an employee', async () => {
    expect((await deleteTeamById('employee')).status).toBe(403);
    expect(deleteTeamMock).not.toHaveBeenCalled();
  });

  it('answers 403 to a manager who does not manage the team', async () => {
    findTeamMock.mockResolvedValue({ ...dbTeam, managerId: 'someone-else' });
    expect((await deleteTeamById('manager')).status).toBe(403);
    expect(deleteTeamMock).not.toHaveBeenCalled();
  });

  it('answers 204 with no body to the team manager', async () => {
    const res = await deleteTeamById('manager');
    expect(res.status).toBe(204);
    expect(res.text).toBe('');
    expect(deleteTeamMock).toHaveBeenCalledWith({ where: { id: TEAM_ID } });
  });

  it('lets the admin delete any team', async () => {
    findTeamMock.mockResolvedValue({ ...dbTeam, managerId: 'someone-else' });
    expect((await deleteTeamById('admin')).status).toBe(204);
  });
});

describe('PUT /api/v1/teams/:id/members/:userId', () => {
  beforeEach(() => {
    findTeamMock.mockResolvedValue({ ...dbTeam, managerId: 'manager-id' });
    queryRawMock.mockResolvedValue([{ role: 'employee' }]);
    upsertMemberMock.mockResolvedValue({});
  });

  it('answers 401 without session', async () => {
    expect((await memberRequest('PUT', null)).status).toBe(401);
  });

  it('answers 403 to an employee', async () => {
    expect((await memberRequest('PUT', 'employee')).status).toBe(403);
    expect(upsertMemberMock).not.toHaveBeenCalled();
  });

  it('answers 400 when userId is not a UUID', async () => {
    expect((await memberRequest('PUT', 'manager', 'not-a-uuid')).status).toBe(400);
  });

  it('answers 404 when the team does not exist', async () => {
    findTeamMock.mockResolvedValue(null);
    expect((await memberRequest('PUT', 'manager')).status).toBe(404);
  });

  it('answers 403 to a manager who does not manage the team', async () => {
    findTeamMock.mockResolvedValue({ ...dbTeam, managerId: 'someone-else' });
    expect((await memberRequest('PUT', 'manager')).status).toBe(403);
  });

  it('answers 404 when the user does not exist', async () => {
    queryRawMock.mockResolvedValue([]);
    expect((await memberRequest('PUT', 'manager')).status).toBe(404);
  });

  it('answers 204 with no body to the team manager', async () => {
    const res = await memberRequest('PUT', 'manager');
    expect(res.status).toBe(204);
    expect(res.text).toBe('');
  });

  it('answers 204 again when the user is already a member', async () => {
    expect((await memberRequest('PUT', 'manager')).status).toBe(204);
    expect((await memberRequest('PUT', 'manager')).status).toBe(204);
  });

  it('answers 400 with the contract error format when the user is the admin', async () => {
    queryRawMock.mockResolvedValue([{ role: 'admin' }]);

    const res = await memberRequest('PUT', 'manager');

    expect(res.status).toBe(400);
    expect(JSON.parse(res.text).error).toMatchObject({
      code: 'VALIDATION_ERROR',
      details: [{ field: 'userId', issue: 'invalid' }],
    });
    expect(upsertMemberMock).not.toHaveBeenCalled();
  });
});

describe('DELETE /api/v1/teams/:id/members/:userId', () => {
  beforeEach(() => {
    findTeamMock.mockResolvedValue({ ...dbTeam, managerId: 'manager-id' });
    findUserMock.mockResolvedValue({ role: 'employee', deletedAt: null });
    deleteMembersMock.mockResolvedValue({ count: 1 });
  });

  it('answers 404 when the user does not exist', async () => {
    findUserMock.mockResolvedValue(null);
    expect((await memberRequest('DELETE', 'manager')).status).toBe(404);
    expect(deleteMembersMock).not.toHaveBeenCalled();
  });

  it('answers 400 when userId is not a UUID, without deleting', async () => {
    expect((await memberRequest('DELETE', 'manager', 'not-a-uuid')).status).toBe(400);
    expect(deleteMembersMock).not.toHaveBeenCalled();
  });

  it('answers 404 when the team does not exist, without deleting', async () => {
    findTeamMock.mockResolvedValue(null);
    expect((await memberRequest('DELETE', 'manager')).status).toBe(404);
    expect(deleteMembersMock).not.toHaveBeenCalled();
  });

  it('answers 204 and removes the membership of an anonymized user', async () => {
    findUserMock.mockResolvedValue({ id: MEMBER_ID, role: 'employee', deletedAt: new Date() });
    expect((await memberRequest('DELETE', 'manager')).status).toBe(204);
    expect(deleteMembersMock).toHaveBeenCalledWith({ where: { teamId: TEAM_ID, userId: MEMBER_ID } });
  });

  it('answers 204 when the user exists but is not a member', async () => {
    deleteMembersMock.mockResolvedValue({ count: 0 });
    expect((await memberRequest('DELETE', 'manager')).status).toBe(204);
  });

  it('answers 403 to an employee', async () => {
    expect((await memberRequest('DELETE', 'employee')).status).toBe(403);
    expect(deleteMembersMock).not.toHaveBeenCalled();
  });

  it('answers 403 to a manager who does not manage the team', async () => {
    findTeamMock.mockResolvedValue({ ...dbTeam, managerId: 'someone-else' });
    expect((await memberRequest('DELETE', 'manager')).status).toBe(403);
  });

  it('removes the membership and answers 204 to the team manager', async () => {
    const res = await memberRequest('DELETE', 'manager');
    expect(res.status).toBe(204);
    expect(deleteMembersMock).toHaveBeenCalledWith({ where: { teamId: TEAM_ID, userId: MEMBER_ID } });
  });
});
