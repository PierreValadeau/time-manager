import { describe, it, expect, beforeEach } from 'vitest';
import prisma from '../../../src/lib/prisma';
import { api, createSession, createWorld, useServer, type World } from './harness';

useServer();

let w: World;
beforeEach(async () => {
  w = await createWorld();
});

const PERIOD = 'from=2026-10-05&to=2026-10-11';

describe('POST /teams', () => {
  it('lets a manager create a team they manage (201)', async () => {
    const res = await api(w.nadia, 'POST', '/teams', { name: 'Logistique', breakMinutes: 45 });

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ name: 'Logistique', breakMinutes: 45, manager: { id: w.nadia.id } });
    expect(await prisma.team.count({ where: { name: 'Logistique', managerId: w.nadia.id } })).toBe(1);
  });

  it('answers 401 without session', async () => {
    expect((await api(null, 'POST', '/teams', { name: 'Logistique' })).status).toBe(401);
  });

  it('answers 403 to an employee', async () => {
    expect((await api(w.camille, 'POST', '/teams', { name: 'Logistique' })).status).toBe(403);
    expect(await prisma.team.count({ where: { name: 'Logistique' } })).toBe(0);
  });
});

describe('GET /teams', () => {
  it('lists every team to a manager, only their own teams to an employee', async () => {
    expect((await api(w.nadia, 'GET', '/teams')).body.meta.total).toBe(2);
    const mine = await api(w.camille, 'GET', '/teams');
    expect(mine.status).toBe(200);
    expect(mine.body.data.map((team: { name: string }) => team.name)).toEqual(['Support']);
  });

  it('answers 401 without session', async () => {
    expect((await api(null, 'GET', '/teams')).status).toBe(401);
  });

  // No 403 case: every signed-in role may list teams, an employee only sees their own (above)
});

describe('GET /teams/:id', () => {
  it('lets a member read their team, with its members', async () => {
    const res = await api(w.camille, 'GET', `/teams/${w.support.id}`);
    expect(res.status).toBe(200);
    expect(res.body.members.map((member: { id: string }) => member.id)).toEqual([w.camille.id]);
  });

  it('answers 401 without session', async () => {
    expect((await api(null, 'GET', `/teams/${w.support.id}`)).status).toBe(401);
  });

  it('answers 403 to an employee who is not a member', async () => {
    expect((await api(w.bruno, 'GET', `/teams/${w.support.id}`)).status).toBe(403);
  });
});

describe('GET /teams/:id/summary and /teams/:id/clocks', () => {
  const paths = (id: string) => [`/teams/${id}/summary?${PERIOD}`, `/teams/${id}/clocks?${PERIOD}`];

  beforeEach(async () => {
    await createSession(w.camille, '2026-10-05T07:00:00Z', '2026-10-05T15:00:00Z');
  });

  it('gives the team manager the averages and the sessions of the members', async () => {
    const summary = await api(w.nadia, 'GET', `/teams/${w.support.id}/summary?${PERIOD}`);
    expect(summary.status).toBe(200);
    expect(summary.body.members.map((member: { userId: string }) => member.userId)).toEqual([w.camille.id]);

    const clocks = await api(w.nadia, 'GET', `/teams/${w.support.id}/clocks?${PERIOD}`);
    expect(clocks.status).toBe(200);
    expect(clocks.body.data).toEqual([expect.objectContaining({ userId: w.camille.id, user: expect.any(Object) })]);
  });

  it('answers 401 without session', async () => {
    for (const path of paths(w.support.id)) expect((await api(null, 'GET', path)).status).toBe(401);
  });

  it.each([
    ['a member employee', 'camille'],
    ['the manager of another team', 'marc'],
  ] as const)('answers 403 to %s', async (_case, caller) => {
    for (const path of paths(w.support.id)) expect((await api(w[caller], 'GET', path)).status).toBe(403);
  });
});

describe('PUT /teams/:id', () => {
  const edit = (managerId: string) => ({ name: 'Support N1', description: null, managerId, breakMinutes: 30 });

  it('lets the team manager update it, and the admin reassign it', async () => {
    const res = await api(w.nadia, 'PUT', `/teams/${w.support.id}`, edit(w.nadia.id));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ name: 'Support N1', breakMinutes: 30 });

    expect((await api(w.admin, 'PUT', `/teams/${w.support.id}`, edit(w.marc.id))).status).toBe(200);
    expect((await prisma.team.findUniqueOrThrow({ where: { id: w.support.id } })).managerId).toBe(w.marc.id);
  });

  it('answers 401 without session', async () => {
    expect((await api(null, 'PUT', `/teams/${w.support.id}`, edit(w.nadia.id))).status).toBe(401);
  });

  it.each([
    ['an employee', 'camille'],
    ['the manager of another team', 'marc'],
  ] as const)('answers 403 to %s', async (_case, caller) => {
    expect((await api(w[caller], 'PUT', `/teams/${w.support.id}`, edit(w.nadia.id))).status).toBe(403);
    expect((await prisma.team.findUniqueOrThrow({ where: { id: w.support.id } })).name).toBe('Support');
  });
});

describe('DELETE /teams/:id', () => {
  it('lets the team manager delete it (204), the members keep their account', async () => {
    expect((await api(w.nadia, 'DELETE', `/teams/${w.support.id}`)).status).toBe(204);
    expect(await prisma.team.findUnique({ where: { id: w.support.id } })).toBeNull();
    expect(await prisma.user.findUnique({ where: { id: w.camille.id } })).not.toBeNull();
  });

  it('answers 401 without session', async () => {
    expect((await api(null, 'DELETE', `/teams/${w.support.id}`)).status).toBe(401);
  });

  it.each([
    ['an employee', 'camille'],
    ['the manager of another team', 'marc'],
  ] as const)('answers 403 to %s', async (_case, caller) => {
    expect((await api(w[caller], 'DELETE', `/teams/${w.support.id}`)).status).toBe(403);
    expect(await prisma.team.findUnique({ where: { id: w.support.id } })).not.toBeNull();
  });
});

describe('PUT and DELETE /teams/:id/members/:userId', () => {
  const member = () => `/teams/${w.support.id}/members/${w.bruno.id}`;
  const isMember = async () => (await prisma.teamMember.count({ where: { teamId: w.support.id, userId: w.bruno.id } })) === 1;

  it('lets the team manager add a member (204, idempotent), then remove them (204)', async () => {
    expect((await api(w.nadia, 'PUT', member())).status).toBe(204);
    expect((await api(w.nadia, 'PUT', member())).status).toBe(204);
    expect(await isMember()).toBe(true);

    expect((await api(w.nadia, 'DELETE', member())).status).toBe(204);
    expect(await isMember()).toBe(false);
  });

  it('answers 401 without session', async () => {
    expect((await api(null, 'PUT', member())).status).toBe(401);
    expect((await api(null, 'DELETE', member())).status).toBe(401);
  });

  it.each([
    ['an employee', 'camille'],
    ['the manager of another team', 'marc'],
  ] as const)('answers 403 to %s', async (_case, caller) => {
    expect((await api(w[caller], 'PUT', member())).status).toBe(403);
    expect(await isMember()).toBe(false);

    await prisma.teamMember.create({ data: { teamId: w.support.id, userId: w.bruno.id } });
    expect((await api(w[caller], 'DELETE', member())).status).toBe(403);
    expect(await isMember()).toBe(true);
  });

  it('never adds the admin account to a team (400)', async () => {
    const res = await api(w.admin, 'PUT', `/teams/${w.support.id}/members/${w.admin.id}`);
    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual([{ field: 'userId', issue: 'invalid' }]);
  });
});
