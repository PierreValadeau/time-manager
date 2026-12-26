import { beforeEach, describe, expect, it } from 'vitest';
import prisma from '../../../src/lib/prisma';
import { anonymizeUser } from '../../../src/services/user.service';
import { api, createSession, createWorld, useServer, type World } from './harness';

useServer();

let w: World;
beforeEach(async () => {
  w = await createWorld();
});

const day = {
  clockIn: '2026-10-05T07:00:00Z',
  clockOut: '2026-10-05T15:00:00Z',
  reason: 'Badge oublié toute la journée',
};

describe('POST /clocks', () => {
  it('clocks in (201) then out (200), and the session is stored', async () => {
    const arrival = await api(w.camille, 'POST', '/clocks');
    expect(arrival.status).toBe(201);
    expect(arrival.body).toMatchObject({ userId: w.camille.id, clockOut: null, status: 'open' });

    const departure = await api(w.camille, 'POST', '/clocks');
    expect(departure.status).toBe(200);
    expect(departure.body).toMatchObject({ id: arrival.body.id, status: 'closed' });
    expect(
      await prisma.clock.count({ where: { userId: w.camille.id, clockOut: { not: null } } })
    ).toBe(1);
  });

  it('answers 401 without session', async () => {
    expect((await api(null, 'POST', '/clocks')).status).toBe(401);
  });

  it('answers 403 to the admin, who never clocks', async () => {
    expect((await api(w.admin, 'POST', '/clocks')).status).toBe(403);
    expect(await prisma.clock.count()).toBe(0);
  });

  // one open session per employee, even under concurrent requests.
  // A request that arrives after another one finished toggles normally (200 then 201 again)
  it('never opens two sessions under parallel requests: the others get 409, never a 500', async () => {
    const PARALLEL = 10;
    const responses = await Promise.all(
      Array.from({ length: PARALLEL }, () => api(w.camille, 'POST', '/clocks'))
    );

    const count = (status: number) => responses.filter(res => res.status === status).length;
    expect(count(201) + count(200) + count(409)).toBe(PARALLEL);
    expect(count(201)).toBeGreaterThanOrEqual(1);
    expect(count(409)).toBeGreaterThanOrEqual(1);
    expect(responses.find(res => res.status === 409)?.body.error.code).toBe('CONFLICT');

    // Each 201 stored one session, each 200 closed one: what is left open is their difference
    const sessions = await prisma.clock.findMany({
      where: { userId: w.camille.id },
      orderBy: { clockIn: 'asc' },
    });
    expect(sessions).toHaveLength(count(201));
    const open = sessions.filter(session => session.clockOut === null);
    expect(open).toHaveLength(count(201) - count(200));
    expect(open.length).toBeLessThanOrEqual(1);
    // One after the other: no session starts before the previous one ended
    for (let i = 1; i < sessions.length; i++) {
      expect(sessions[i].clockIn.getTime()).toBeGreaterThanOrEqual(
        sessions[i - 1].clockOut!.getTime()
      );
    }
  });
});

describe('GET /users/:id/clocks, /current and /summary', () => {
  const paths = (id: string) => [
    `/users/${id}/clocks`,
    `/users/${id}/clocks/current`,
    `/users/${id}/clocks/summary?from=2026-10-05&to=2026-10-11`,
  ];

  beforeEach(async () => {
    await createSession(w.camille, '2026-10-05T07:00:00Z', '2026-10-05T15:00:00Z');
  });

  it('lets an employee read their own clocks, through "me" too', async () => {
    const list = await api(w.camille, 'GET', '/users/me/clocks');
    expect(list.status).toBe(200);
    expect(list.body.meta.total).toBe(1);

    expect((await api(w.camille, 'GET', '/users/me/clocks/current')).body).toBeNull();
    const summary = await api(
      w.camille,
      'GET',
      '/users/me/clocks/summary?from=2026-10-05&to=2026-10-11'
    );
    expect(summary.body.totalMinutes).toBe(480);
  });

  it.each([
    ['the manager of the employee', 'nadia'],
    ['the admin', 'admin'],
  ] as const)('lets %s read them', async (_case, reader) => {
    for (const path of paths(w.camille.id))
      expect((await api(w[reader], 'GET', path)).status).toBe(200);
  });

  it('answers 401 without session', async () => {
    for (const path of paths(w.camille.id)) expect((await api(null, 'GET', path)).status).toBe(401);
  });

  it.each([
    ['another employee', 'bruno'],
    ['a manager of another team', 'marc'],
  ] as const)('answers 403 to %s', async (_case, reader) => {
    for (const path of paths(w.camille.id))
      expect((await api(w[reader], 'GET', path)).status).toBe(403);
  });
});

describe('PUT /clocks/:id', () => {
  const correction = {
    clockIn: '2026-10-05T07:00:00Z',
    clockOut: '2026-10-05T16:00:00Z',
    reason: 'Départ oublié',
  };

  it.each([
    ['the manager of the employee', 'nadia'],
    ['the admin', 'admin'],
  ] as const)('lets %s correct a session, traced with the author', async (_case, caller) => {
    const session = await createSession(w.camille, '2026-10-05T07:00:00Z', null);

    const res = await api(w[caller], 'PUT', `/clocks/${session.id}`, correction);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'closed', workedMinutes: 540 });
    expect(await prisma.clock.findUniqueOrThrow({ where: { id: session.id } })).toMatchObject({
      correctedById: w[caller].id,
      correctionReason: correction.reason,
    });
  });

  it('answers 401 without session', async () => {
    const session = await createSession(w.camille, '2026-10-05T07:00:00Z', null);
    expect((await api(null, 'PUT', `/clocks/${session.id}`, correction)).status).toBe(401);
  });

  it.each([
    ['the employee', 'camille'],
    ['a manager of another team', 'marc'],
  ] as const)('answers 403 to %s, and changes nothing', async (_case, caller) => {
    const session = await createSession(w.camille, '2026-10-05T07:00:00Z', null);

    expect((await api(w[caller], 'PUT', `/clocks/${session.id}`, correction)).status).toBe(403);
    expect(
      (await prisma.clock.findUniqueOrThrow({ where: { id: session.id } })).correctedById
    ).toBeNull();
  });

  it('answers 404 for a session of an anonymized account, even to its former manager', async () => {
    const session = await createSession(w.camille, '2026-10-05T07:00:00Z', null);
    await anonymizeUser(w.admin, w.camille.id);

    for (const caller of [w.nadia, w.admin]) {
      expect((await api(caller, 'PUT', `/clocks/${session.id}`, correction)).status).toBe(404);
    }
  });
});

describe('POST /users/:id/clocks', () => {
  it('lets the manager of the employee add a missed day (201), traced as a correction', async () => {
    const res = await api(w.nadia, 'POST', `/users/${w.camille.id}/clocks`, day);

    expect(res.status).toBe(201);
    // Support has a 60 min break
    expect(res.body).toMatchObject({
      userId: w.camille.id,
      status: 'closed',
      workedMinutes: 480,
      breakMinutes: 60,
    });
    expect(await prisma.clock.findUniqueOrThrow({ where: { id: res.body.id } })).toMatchObject({
      correctedById: w.nadia.id,
      correctionReason: day.reason,
    });
  });

  it('answers 401 without session', async () => {
    expect((await api(null, 'POST', `/users/${w.camille.id}/clocks`, day)).status).toBe(401);
  });

  it.each([
    ['the employee themselves', 'camille'],
    ['a manager of another team', 'marc'],
  ] as const)('answers 403 to %s', async (_case, caller) => {
    expect((await api(w[caller], 'POST', `/users/${w.camille.id}/clocks`, day)).status).toBe(403);
    expect(await prisma.clock.count()).toBe(0);
  });

  it('answers 404 for an anonymized employee', async () => {
    await anonymizeUser(w.admin, w.camille.id);
    expect((await api(w.admin, 'POST', `/users/${w.camille.id}/clocks`, day)).status).toBe(404);
    expect(await prisma.clock.count()).toBe(0);
  });

  it('answers 409 when the day overlaps a session of the employee', async () => {
    await createSession(w.camille, '2026-10-05T14:00:00Z', '2026-10-05T18:00:00Z');
    const res = await api(w.nadia, 'POST', `/users/${w.camille.id}/clocks`, day);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONFLICT');
    expect(await prisma.clock.count()).toBe(1);
  });
});
