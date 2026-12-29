import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  API_LIMIT_PER_MINUTE,
  apiLimiter,
  authLimiter,
  CHANGE_PASSWORD_LIMIT,
  changePasswordLimiter,
  forgotPasswordLimiter,
  USER_LIMIT_PER_MINUTE,
  userLimiter,
} from '../../../src/middlewares/rateLimit';
import AppError from '../../../src/errors/AppError';
import errorHandler from '../../../src/middlewares/errorHandler';

// A fake authenticate: the x-user header plays the role of the access token
const buildApp = () => {
  const app = express();
  app.use((req, _res, next) => {
    const id = req.header('x-user');
    if (id) req.user = { id, role: 'employee' };
    next();
  });
  app.get('/', userLimiter, (_req, res) => {
    res.json({ ok: true });
  });
  // apiLimiter runs before authentication: here every request is refused with 401
  app.get('/private', apiLimiter, (_req, _res, next) => {
    next(new AppError(401, 'UNAUTHENTICATED', 'Session absente ou expirée'));
  });

  app.post('/login', authLimiter, (req, res, next) => {
    if (req.header('x-correct')) return void res.sendStatus(200);
    next(new AppError(401, 'UNAUTHENTICATED', 'Email ou mot de passe incorrect')); 
  });

  // Fails like a wrong current password, unless the x-correct header is set
  app.put('/password', changePasswordLimiter, (req, res, next) => {
    if (req.header('x-correct')) return void res.sendStatus(204);
    next(new AppError(400, 'VALIDATION_ERROR', 'Mot de passe actuel incorrect'));
  });

  app.post('/forgot', forgotPasswordLimiter, (_req, res) => {
    res.sendStatus(202);
  });

  app.use(errorHandler);
  return app;
};

let server: Server;
let baseUrl: string;

beforeAll(() => {
  server = buildApp().listen(0);
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.close();
});

beforeEach(async () => {
  await Promise.all(['user:alice', 'user:bob'].map(key => userLimiter.resetKey(key)));
  await Promise.all(
    ['change-password:alice', 'change-password:bob'].map(key => changePasswordLimiter.resetKey(key)),
  );
});

const get = async (user?: string) => {
  const res = await fetch(baseUrl, { headers: user ? { 'x-user': user } : {} });
  return { status: res.status, headers: res.headers, body: await res.json() };
};

// Uses up the quota of a user (or of the IP without user)
const exhaust = async (user?: string) => {
  for (let i = 0; i < USER_LIMIT_PER_MINUTE; i++) {
    expect((await get(user)).status).toBe(200);
  }
};

describe('userLimiter', () => {
  it('answers 429 RATE_LIMITED once a user exceeds the limit', async () => {
    await exhaust('alice');

    const res = await get('alice');
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
    expect(res.headers.get('retry-after')).not.toBeNull();
  });

  it('counts each user separately, even from the same IP', async () => {
    await exhaust('alice');
    expect((await get('alice')).status).toBe(429);
    expect((await get('bob')).status).toBe(200);
  });

  it('falls back to the IP without a user', async () => {
    await exhaust();
    expect((await get()).status).toBe(429);
    // A logged-in user from the same IP is not affected
    expect((await get('bob')).status).toBe(200);
  });
});

describe('apiLimiter', () => {
  it('limits requests per IP before authentication, even unauthenticated ones', async () => {
    // In batches: 1000 requests one by one can exceed the test timeout on a busy machine
    const batchSize = 50;
    for (let sent = 0; sent < API_LIMIT_PER_MINUTE; sent += batchSize) {
      const count = Math.min(batchSize, API_LIMIT_PER_MINUTE - sent);
      const statuses = await Promise.all(
        Array.from({ length: count }, async () => {
          const res = await fetch(`${baseUrl}/private`);
          await res.text();
          return res.status;
        }),
      );
      expect(statuses).toEqual(Array(count).fill(401));
    }
    const res = await fetch(`${baseUrl}/private`);
    expect(res.status).toBe(429);
    expect((await res.json()).error.code).toBe('RATE_LIMITED');
  }, 20_000);
});

describe('authLimiter', () => {
  it('does not count the successful logins: an office shares one IP', async () => {
    for (let i = 0; i < 6; i++) {
      const res = await fetch(`${baseUrl}/login`, { method: 'POST', headers: { 'x-correct': '1' } });
      expect(res.status).toBe(200);
    }
  });

  it('answers 429 RATE_LIMITED on the 6th attempt, failed attempts inclued', async () => {
    //Section 3 of the contract: 5 attemps per 15 minutes
    for (let i = 0; i < 5; i++) {
      expect((await fetch(`${baseUrl}/login`, { method: 'POST' })).status).toBe(401);
    }

    const res = await fetch(`${baseUrl}/login`, { method: 'POST' }); 
    expect(res.status).toBe(429); 
    expect((await res.json()).error.code).toBe('RATE_LIMITED'); 
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(14 * 60);
  });
});

describe('changePasswordLimiter', () => {
  const putPassword = async (user: string) => {
    const res = await fetch(`${baseUrl}/password`, { method: 'PUT', headers: { 'x-user': user } });
    return { status: res.status, headers: res.headers, body: await res.json() };
  };

  // Uses up the attempts of a user, each one failing with 400
  const exhaustAttempts = async (user: string) => {
    for (let i = 0; i < CHANGE_PASSWORD_LIMIT; i++) {
      expect((await putPassword(user)).status).toBe(400);
    }
  };

  it('does not count the successful changes', async () => {
    for (let i = 0; i < CHANGE_PASSWORD_LIMIT + 1; i++) {
      const res = await fetch(`${baseUrl}/password`, { method: 'PUT', headers: { 'x-user': 'alice', 'x-correct': '1' } });
      expect(res.status).toBe(204);
    }
    await exhaustAttempts('alice');
    expect((await putPassword('alice')).status).toBe(429);
  });

  it('answers 429 RATE_LIMITED on the 6th attempt within 15 minutes, failed attempts included', async () => {
    // PR #35 review: same limit as the login (contract, section 3), against brute force
    expect(CHANGE_PASSWORD_LIMIT).toBe(5);
    await exhaustAttempts('alice');

    const res = await putPassword('alice');
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(14 * 60);
  });

  it('counts each user separately, even from the same IP', async () => {
    await exhaustAttempts('alice');
    expect((await putPassword('alice')).status).toBe(429);
    expect((await putPassword('bob')).status).toBe(400);
  });

  it('does not share its counter with userLimiter', async () => {
    await exhaustAttempts('alice');
    expect((await putPassword('alice')).status).toBe(429);
    // The rest of the app stays usable
    expect((await get('alice')).status).toBe(200);
  });
});

describe('forgotPasswordLimiter', () => {
  // A single test: both limiters count per IP and cannot be reset between tests from here
  it('counts its own 5 attempts per 15 minutes, separately from authLimiter', async () => {
    // Login blocked first: a shared counter would refuse "forgot password" right away
    let login = 0;
    for (let i = 0; i < 6; i++) {
      login = (await fetch(`${baseUrl}/login`, { method: 'POST' })).status;
    }
    expect(login).toBe(429);

    for (let i = 0; i < 5; i++) {
      expect((await fetch(`${baseUrl}/forgot`, { method: 'POST' })).status).toBe(202);
    }

    const res = await fetch(`${baseUrl}/forgot`, { method: 'POST' });
    expect(res.status).toBe(429);
    expect((await res.json()).error.code).toBe('RATE_LIMITED');
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(14 * 60);
  });
});
