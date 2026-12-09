import type { AddressInfo, Server } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { probe, type Readiness, startHealthServer } from '../src/health.js';

let server: Server | undefined;

afterEach(() => {
  server?.close();
});

async function serve(readiness: () => Promise<Readiness>) {
  server = await startHealthServer(0, readiness);
  const { port } = server.address() as AddressInfo;
  return (path: string, method = 'GET') =>
    fetch(`http://localhost:${String(port)}${path}`, { method });
}

const allOk: Readiness = { database: 'ok', redis: 'ok', workers: 'ok' };

describe('worker health endpoints', () => {
  it('answers liveness without checking anything', async () => {
    const get = await serve(() => Promise.reject(new Error('not called')));
    const res = await get('/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok' });
  });

  it('is ready only when every check is ok', async () => {
    let checks = allOk;
    const get = await serve(() => Promise.resolve(checks));
    expect((await get('/health/ready')).status).toBe(200);

    checks = { ...allOk, redis: 'error' };
    const res = await get('/health/ready');
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ status: 'unavailable', checks });
  });

  it('is not ready when the checks themselves fail, and serves nothing else', async () => {
    const get = await serve(() => Promise.reject(new Error('boom')));
    expect((await get('/health/ready')).status).toBe(503);
    expect((await get('/metrics')).status).toBe(404);
    expect((await get('/health', 'POST')).status).toBe(405);
  });

  it('probe turns a failure into "error"', async () => {
    expect(await probe(() => Promise.resolve(1))).toBe('ok');
    expect(await probe(() => Promise.reject(new Error('down')))).toBe('error');
  });
});
