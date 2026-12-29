import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import app from '../../../src/app';

let server: Server;
let url: string;

beforeAll(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/auth/login`;
});

afterAll(() => {
  server.close();
});

// The limiter runs before the validation: an empty body counts as a failed attempt, without a database
const attempt = async (forwardedFor: string) =>
  (await fetch(url, { method: 'POST', headers: { 'x-forwarded-for': forwardedFor } })).status;

describe('client address behind the reverse proxy', () => {
  it('limits the address added by the proxy, whatever the client claims before it', async () => {
    for (let i = 1; i <= 5; i++) {
      expect(await attempt(`198.51.100.${i}, 203.0.113.1`)).toBe(400);
    }
    expect(await attempt('198.51.100.6, 203.0.113.1')).toBe(429);
  });

  it('counts each client separately', async () => {
    for (let i = 0; i < 6; i++) await attempt('203.0.113.2');
    expect(await attempt('203.0.113.2')).toBe(429);
    expect(await attempt('203.0.113.3')).toBe(400);
  });
});
