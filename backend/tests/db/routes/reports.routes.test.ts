import { describe, it, expect, beforeEach } from 'vitest';
import { api, createSession, createWorld, useServer, type World } from './harness';

useServer();

let w: World;
beforeEach(async () => {
  w = await createWorld();
  await createSession(w.camille, '2026-10-05T07:00:00Z', '2026-10-05T15:00:00Z');
  await createSession(w.bruno, '2026-10-05T08:00:00Z', '2026-10-05T16:00:00Z');
});

const PERIOD = 'from=2026-10-05&to=2026-10-11';

describe('GET /reports', () => {
  it('gives the admin every employee, and a manager the employees of their teams', async () => {
    const all = await api(w.admin, 'GET', `/reports?${PERIOD}`);
    expect(all.status).toBe(200);
    expect(all.body.scope).toEqual({ teamId: null, employees: 2 });

    const mine = await api(w.nadia, 'GET', `/reports?${PERIOD}`);
    expect(mine.body.scope.employees).toBe(1);
    expect(mine.body.byTeam.map((team: { name: string }) => team.name)).toEqual(['Support']);
  });

  it('answers 401 without session', async () => {
    expect((await api(null, 'GET', `/reports?${PERIOD}`)).status).toBe(401);
  });

  it('answers 403 to an employee, and to a manager asking for a team they do not manage', async () => {
    expect((await api(w.camille, 'GET', `/reports?${PERIOD}`)).status).toBe(403);
    expect((await api(w.nadia, 'GET', `/reports?${PERIOD}&teamId=${w.ventes.id}`)).status).toBe(403);
  });
});
