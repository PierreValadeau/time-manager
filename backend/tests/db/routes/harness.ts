import { afterAll, afterEach, beforeAll, beforeEach, vi } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { UserRole } from '@prisma/client';
import app from '../../../src/app';
import prisma from '../../../src/lib/prisma';
import { ACCESS_TOKEN_COOKIE, signAccessToken } from '../../../src/lib/jwt';
import { hashPassword } from '../../../src/lib/password';
import { apiLimiter, authLimiter, forgotPasswordLimiter } from '../../../src/middlewares/rateLimit';

// Real app over HTTP, real PostgreSQL: only the external services (SMTP, Microsoft) are mocked
// by the test files. tests/db/setup.ts empties every table before each test

export const PASSWORD = 'Motdepasse-solide-42';
const IP = '127.0.0.1';

export type Account = { id: string; role: UserRole; email: string };
export type Caller = Account | null;

let baseUrl = '';

// Starts the app once per file; limiters are in memory, so each test starts with a fresh quota
export function useServer(): void {
  let server: Server;

  beforeAll(async () => {
    // IPv4 on purpose: the per-IP limiter key is then this exact address (resetKey below)
    server = app.listen(0, IP);
    await new Promise(resolve => server.once('listening', resolve));
    baseUrl = `http://${IP}:${(server.address() as AddressInfo).port}/api/v1`;
  });

  afterAll(async () => {
    // fetch keeps connections alive: close them, or close() waits for their timeout
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  });

  beforeEach(async () => {
    vi.stubEnv('JWT_SECRET', 'test-secret-that-is-at-least-32-characters');
    vi.stubEnv('FRONTEND_URL', 'http://front.test');
    // Every test creates new accounts (new ids): only the per-IP limiters carry over
    await Promise.all([apiLimiter, authLimiter, forgotPasswordLimiter].map(limiter => limiter.resetKey(IP)));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });
}

export const cookieOf = (caller: Account) =>
  `${ACCESS_TOKEN_COOKIE}=${signAccessToken({ id: caller.id, role: caller.role })}`;

// any: each test reads the fields it expects, the shape is checked by the assertions
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type ApiResponse = { status: number; body: any; headers: Headers };

// caller null: no session at all. A string is sent as the raw Cookie header
export async function api(
  caller: Caller | string,
  method: string,
  path: string,
  body?: unknown
): Promise<ApiResponse> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (caller) headers.cookie = typeof caller === 'string' ? caller : cookieOf(caller);

  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'manual',
  });
  const text = await res.text();
  const json = res.headers.get('content-type')?.includes('application/json');
  return { status: res.status, body: json && text ? JSON.parse(text) : text || undefined, headers: res.headers };
}

export async function createAccount(
  role: UserRole,
  name: string,
  options: { password?: boolean; deleted?: boolean } = {}
): Promise<Account> {
  const user = await prisma.user.create({
    data: {
      firstName: name,
      lastName: 'Test',
      email: `${name.toLowerCase()}@trinity.com`,
      role,
      passwordHash: options.password ? await hashPassword(PASSWORD) : null,
      deletedAt: options.deleted ? new Date() : null,
    },
  });
  return { id: user.id, role: user.role, email: user.email };
}

export async function createTeam(name: string, manager: Account, members: Account[], breakMinutes: number | null = null) {
  return prisma.team.create({
    data: {
      name,
      managerId: manager.id,
      breakMinutes,
      members: { create: members.map(member => ({ userId: member.id })) },
    },
  });
}

// Support: Nadia manages Camille. Ventes: Marc manages Bruno. Nadia and Marc are in no team
export async function createWorld() {
  const [admin, nadia, marc, camille, bruno] = await Promise.all([
    createAccount('admin', 'Admin'),
    createAccount('manager', 'Nadia'),
    createAccount('manager', 'Marc'),
    createAccount('employee', 'Camille'),
    createAccount('employee', 'Bruno'),
  ]);
  const support = await createTeam('Support', nadia, [camille], 60);
  const ventes = await createTeam('Ventes', marc, [bruno]);
  return { admin, nadia, marc, camille, bruno, support, ventes };
}

export type World = Awaited<ReturnType<typeof createWorld>>;

// A closed session, written straight to the database
export const createSession = (user: Account, clockIn: string, clockOut: string | null) =>
  prisma.clock.create({
    data: { userId: user.id, clockIn: new Date(clockIn), clockOut: clockOut ? new Date(clockOut) : null },
  });
