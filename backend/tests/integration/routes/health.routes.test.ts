import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import app from '../../../src/app';

// Any database access throws: a 200 proves the route never touches it
vi.mock('../../../src/lib/prisma', () => ({
  default: new Proxy({}, { get: () => { throw new Error('database touched'); } }),
}));

let server: Server;
let baseUrl: string;

beforeAll(() => {
  server = app.listen(0);
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.close();
});

describe('GET /api/v1/health', () => {
  // A liveness probe: the 200 comes without any session and without the database (see the mock)
  it('answers 200 { status: "ok" } without any session', async () => {
    const res = await fetch(`${baseUrl}/api/v1/health`);

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/^application\/json/);
    expect(await res.json()).toEqual({ status: 'ok' });
  });

  it('goes through helmet like every other route', async () => {
    const res = await fetch(`${baseUrl}/api/v1/health`);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  });

  // The front and the API share the same origin: no other site may read the answers
  it('sends no CORS header', async () => {
    const res = await fetch(`${baseUrl}/api/v1/health`, { headers: { origin: 'https://other.example' } });
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
  });
});
