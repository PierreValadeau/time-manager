import { describe, it, expect, beforeEach } from 'vitest';
import prisma from '../../../src/lib/prisma';
import { api, createWorld, useServer, type Account, type World } from './harness';

useServer();

let w: World;
beforeEach(async () => {
  w = await createWorld();
});

const period = { startDate: '2026-11-02', endDate: '2026-11-06' };

// A pending leave, written straight to the database
const createLeave = (owner: Account) =>
  prisma.leave.create({
    data: { userId: owner.id, startDate: new Date(period.startDate), endDate: new Date(period.endDate) },
  });

describe('POST /leaves', () => {
  it('lets an employee declare a leave (201), pending', async () => {
    const res = await api(w.camille, 'POST', '/leaves', period);

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ userId: w.camille.id, ...period, status: 'pending' });
    expect(await prisma.leave.count({ where: { userId: w.camille.id } })).toBe(1);
  });

  it('answers 401 without session', async () => {
    expect((await api(null, 'POST', '/leaves', period)).status).toBe(401);
  });

  it('answers 403 to the admin, who does not clock', async () => {
    expect((await api(w.admin, 'POST', '/leaves', period)).status).toBe(403);
    expect(await prisma.leave.count()).toBe(0);
  });
});

describe('GET /leaves', () => {
  it('lists to a manager the leaves of their teams only', async () => {
    await createLeave(w.camille);
    await createLeave(w.bruno);

    const res = await api(w.nadia, 'GET', '/leaves');

    expect(res.status).toBe(200);
    expect(res.body.data.map((leave: { userId: string }) => leave.userId)).toEqual([w.camille.id]);
  });

  it('answers 401 without session', async () => {
    expect((await api(null, 'GET', '/leaves')).status).toBe(401);
  });

  it('answers 403 to an employee', async () => {
    expect((await api(w.camille, 'GET', '/leaves')).status).toBe(403);
  });
});

describe('GET /users/:id/leaves', () => {
  beforeEach(async () => {
    await createLeave(w.camille);
  });

  it('lets an employee read their own leaves, and their manager too', async () => {
    expect((await api(w.camille, 'GET', '/users/me/leaves')).body.meta.total).toBe(1);
    expect((await api(w.nadia, 'GET', `/users/${w.camille.id}/leaves`)).status).toBe(200);
  });

  it('answers 401 without session', async () => {
    expect((await api(null, 'GET', `/users/${w.camille.id}/leaves`)).status).toBe(401);
  });

  it.each([
    ['another employee', 'bruno'],
    ['the manager of another team', 'marc'],
  ] as const)('answers 403 to %s', async (_case, caller) => {
    expect((await api(w[caller], 'GET', `/users/${w.camille.id}/leaves`)).status).toBe(403);
  });
});

describe('PUT /leaves/:id', () => {
  it.each([
    ['the manager of the employee', 'nadia'],
    ['the admin', 'admin'],
  ] as const)('lets %s approve the leave, stored with the approver', async (_case, caller) => {
    const leave = await createLeave(w.camille);

    const res = await api(w[caller], 'PUT', `/leaves/${leave.id}`, { status: 'approved' });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'approved', approvedBy: w[caller].id });
    expect(await prisma.leave.findUniqueOrThrow({ where: { id: leave.id } })).toMatchObject({
      status: 'approved',
      approvedById: w[caller].id,
    });
  });

  it('answers 401 without session', async () => {
    const leave = await createLeave(w.camille);
    expect((await api(null, 'PUT', `/leaves/${leave.id}`, { status: 'approved' })).status).toBe(401);
  });

  it.each([
    ['the employee themselves', 'camille'],
    ['the manager of another team', 'marc'],
  ] as const)('answers 403 to %s, and the leave stays pending', async (_case, caller) => {
    const leave = await createLeave(w.camille);

    expect((await api(w[caller], 'PUT', `/leaves/${leave.id}`, { status: 'approved' })).status).toBe(403);
    expect((await prisma.leave.findUniqueOrThrow({ where: { id: leave.id } })).status).toBe('pending');
  });
});

describe('DELETE /leaves/:id', () => {
  it('lets the employee cancel their own leave (204)', async () => {
    const leave = await createLeave(w.camille);

    expect((await api(w.camille, 'DELETE', `/leaves/${leave.id}`)).status).toBe(204);
    expect(await prisma.leave.findUnique({ where: { id: leave.id } })).toBeNull();
  });

  it('answers 401 without session', async () => {
    const leave = await createLeave(w.camille);
    expect((await api(null, 'DELETE', `/leaves/${leave.id}`)).status).toBe(401);
  });

  // Only the owner cancels, not even their manager
  it.each([
    ['another employee', 'bruno'],
    ['the manager of the employee', 'nadia'],
  ] as const)('answers 403 to %s', async (_case, caller) => {
    const leave = await createLeave(w.camille);

    expect((await api(w[caller], 'DELETE', `/leaves/${leave.id}`)).status).toBe(403);
    expect(await prisma.leave.findUnique({ where: { id: leave.id } })).not.toBeNull();
  });
});
