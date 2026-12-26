import { beforeEach, describe, expect, it, vi } from 'vitest';
import prisma from '../../../src/lib/prisma';
import { sendSetupLink } from '../../../src/services/mail.service';
import { api, createWorld, useServer, type World } from './harness';

// No SMTP in the tests: the link is read from the mock
vi.mock('../../../src/services/mail.service', () => ({
  sendSetupLink: vi.fn(),
  sendResetLink: vi.fn(),
}));

useServer();

let w: World;
beforeEach(async () => {
  w = await createWorld();
});

const newUser = { firstName: 'Jean', lastName: 'Dupont', email: 'jean.dupont@trinity.com' };

describe('POST /users', () => {
  it('lets a manager create an employee (201) and sends the setup link', async () => {
    const res = await api(w.nadia, 'POST', '/users', newUser);

    expect(res.status).toBe(201);
    // In no team yet: the manager gets the reduced profile, without the email
    expect(res.body).toEqual({
      id: expect.any(String),
      firstName: 'Jean',
      lastName: 'Dupont',
      role: 'employee',
    });
    expect(vi.mocked(sendSetupLink)).toHaveBeenCalledWith(
      newUser.email,
      expect.stringContaining('http://front.test/')
    );
    expect(await prisma.user.count({ where: { email: newUser.email } })).toBe(1);
  });

  it('answers 401 without session', async () => {
    expect((await api(null, 'POST', '/users', newUser)).status).toBe(401);
  });

  // no free sign-up, a manager only creates employees, only the admin creates a manager
  it.each([
    ['an employee', 'camille', 'employee'],
    ['a manager creating a manager', 'nadia', 'manager'],
  ] as const)('answers 403 to %s', async (_case, caller, role) => {
    expect((await api(w[caller], 'POST', '/users', { ...newUser, role })).status).toBe(403);
    expect(await prisma.user.count({ where: { email: newUser.email } })).toBe(0);
  });

  it('lets the admin create a manager', async () => {
    const res = await api(w.admin, 'POST', '/users', { ...newUser, role: 'manager' });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ ...newUser, role: 'manager' });
    expect(res.body).not.toHaveProperty('passwordHash');
  });

  it('answers 400 to the admin creating an admin: the role is never assignable', async () => {
    expect((await api(w.admin, 'POST', '/users', { ...newUser, role: 'admin' })).status).toBe(400);
    expect(await prisma.user.count({ where: { email: newUser.email } })).toBe(0);
  });
});

describe('GET /users', () => {
  it('lets a manager list the accounts, with the full profile only in their scope', async () => {
    const res = await api(w.nadia, 'GET', '/users?limit=100');

    expect(res.status).toBe(200);
    expect(res.body.meta.total).toBe(5);
    const byId = new Map(res.body.data.map((user: { id: string }) => [user.id, user]));
    expect(byId.get(w.camille.id)).toHaveProperty('email', w.camille.email);
    // Bruno is in Marc's team: reduced profile
    expect(byId.get(w.bruno.id)).not.toHaveProperty('email');
  });

  it('answers 401 without session', async () => {
    expect((await api(null, 'GET', '/users')).status).toBe(401);
  });

  it('answers 403 to an employee', async () => {
    expect((await api(w.camille, 'GET', '/users')).status).toBe(403);
  });
});

describe('GET /users/:id', () => {
  it('lets an employee read their own account, and the manager read their employee', async () => {
    expect((await api(w.camille, 'GET', '/users/me')).body).toMatchObject({
      id: w.camille.id,
      email: w.camille.email,
    });
    expect((await api(w.nadia, 'GET', `/users/${w.camille.id}`)).body).toMatchObject({
      email: w.camille.email,
    });
  });

  it('gives a manager the reduced profile outside their scope (200, not 403)', async () => {
    const res = await api(w.nadia, 'GET', `/users/${w.bruno.id}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ id: w.bruno.id, firstName: 'Bruno', lastName: 'Test', role: 'employee' });
  });

  it('answers 401 without session', async () => {
    expect((await api(null, 'GET', `/users/${w.camille.id}`)).status).toBe(401);
  });

  it('answers 403 to an employee on someone else', async () => {
    expect((await api(w.bruno, 'GET', `/users/${w.camille.id}`)).status).toBe(403);
  });
});

describe('PUT /users/:id', () => {
  const edit = (account: { email: string }) => ({
    firstName: 'Camille',
    lastName: 'Martin',
    email: account.email,
  });

  it('lets the manager of the employee update them', async () => {
    const res = await api(w.nadia, 'PUT', `/users/${w.camille.id}`, edit(w.camille));

    expect(res.status).toBe(200);
    expect(res.body.lastName).toBe('Martin');
    expect((await prisma.user.findUniqueOrThrow({ where: { id: w.camille.id } })).lastName).toBe(
      'Martin'
    );
  });

  it('lets an employee update their own account with me', async () => {
    const res = await api(w.camille, 'PUT', '/users/me', edit(w.camille));

    expect(res.status).toBe(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: w.camille.id } })).lastName).toBe(
      'Martin'
    );
  });

  it('answers 401 without session', async () => {
    expect((await api(null, 'PUT', `/users/${w.camille.id}`, edit(w.camille))).status).toBe(401);
  });

  it('answers 403 to a manager changing a role: only the admin does', async () => {
    const res = await api(w.nadia, 'PUT', `/users/${w.camille.id}`, {
      ...edit(w.camille),
      role: 'manager',
    });

    expect(res.status).toBe(403);
    expect(await prisma.user.findUniqueOrThrow({ where: { id: w.camille.id } })).toMatchObject({
      role: 'employee',
      lastName: 'Test',
    });
  });

  it('answers 400 to the admin giving the admin role', async () => {
    const res = await api(w.admin, 'PUT', `/users/${w.camille.id}`, {
      ...edit(w.camille),
      role: 'admin',
    });

    expect(res.status).toBe(400);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: w.camille.id } })).role).toBe(
      'employee'
    );
  });

  // a manager never edits another manager, nor an employee outside their teams
  it.each([
    ['a manager on another manager', 'nadia', 'marc'],
    ['a manager outside the teams of the employee', 'nadia', 'bruno'],
    ['an employee on someone else', 'camille', 'bruno'],
  ] as const)('answers 403 to %s', async (_case, caller, target) => {
    expect((await api(w[caller], 'PUT', `/users/${w[target].id}`, edit(w[target]))).status).toBe(
      403
    );
    expect((await prisma.user.findUniqueOrThrow({ where: { id: w[target].id } })).lastName).toBe(
      'Test'
    );
  });
});

describe('DELETE /users/:id', () => {
  it('lets the manager of the employee anonymize them (204): memberships removed, sessions revoked', async () => {
    await prisma.refreshToken.create({
      data: { userId: w.camille.id, tokenHash: 'camille-token', expiresAt: new Date(Date.now() + 86_400_000) },
    });

    const res = await api(w.nadia, 'DELETE', `/users/${w.camille.id}`);

    expect(res.status).toBe(204);
    const account = await prisma.user.findUniqueOrThrow({ where: { id: w.camille.id } });
    expect(account).toMatchObject({
      firstName: 'Utilisateur',
      email: `deleted-${w.camille.id}@anonymized.invalid`,
    });
    expect(account.deletedAt).not.toBeNull();
    expect(await prisma.teamMember.count({ where: { userId: w.camille.id } })).toBe(0);
    expect(await prisma.refreshToken.count({ where: { userId: w.camille.id, revokedAt: null } })).toBe(0);
  });

  it('lets an employee delete their own account with me, and clears the cookies', async () => {
    const res = await api(w.camille, 'DELETE', '/users/me');

    expect(res.status).toBe(204);
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: w.camille.id } })).deletedAt
    ).not.toBeNull();
    const cookies = res.headers.getSetCookie();
    expect(cookies).toHaveLength(2);
    for (const cookie of cookies) expect(cookie).toMatch(/Expires=Thu, 01 Jan 1970/);
  });

  it('answers 401 without session', async () => {
    expect((await api(null, 'DELETE', `/users/${w.camille.id}`)).status).toBe(401);
  });

  it.each([
    ['an employee on someone else', 'camille', 'bruno'],
    ['a manager on another manager', 'nadia', 'marc'],
    ['anyone on the admin account', 'admin', 'admin'],
  ] as const)('answers 403 to %s', async (_case, caller, target) => {
    expect((await api(w[caller], 'DELETE', `/users/${w[target].id}`)).status).toBe(403);
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: w[target].id } })).deletedAt
    ).toBeNull();
  });

  it('answers 409 to the admin on a manager who still manages a team', async () => {
    expect((await api(w.admin, 'DELETE', `/users/${w.nadia.id}`)).status).toBe(409);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: w.nadia.id } })).deletedAt).toBeNull();
  });
});
