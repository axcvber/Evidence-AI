import { createServer, type Server } from 'node:http';

// The worker's health endpoints, for Dokploy's (Docker's) health check (PHASES 5.4). An internal
// port only: no proxy routes to it.

export type Check = 'ok' | 'error';

export interface Readiness {
  database: Check;
  redis: Check;
  /** Every BullMQ worker is running (not closed or stopped). */
  workers: Check;
}

/** Runs `check` and says whether it worked, never throwing. */
export async function probe(check: () => Promise<unknown>): Promise<Check> {
  try {
    await check();
    return 'ok';
  } catch {
    return 'error';
  }
}

/**
 * `GET /health`: the process is up. `GET /health/ready`: Postgres, Redis and the workers are
 * fine (503 with the failing check otherwise).
 */
export function startHealthServer(port: number, ready: () => Promise<Readiness>): Promise<Server> {
  const server = createServer((req, res) => {
    const reply = (status: number, body: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(body));
    };
    const path = (req.url ?? '/').split('?')[0];
    if (req.method !== 'GET') {
      reply(405, { status: 'method not allowed' });
      return;
    }
    if (path === '/health') {
      reply(200, { status: 'ok' });
      return;
    }
    if (path !== '/health/ready') {
      reply(404, { status: 'not found' });
      return;
    }
    ready().then(
      (checks) => {
        const ok = Object.values(checks).every((c) => c === 'ok');
        reply(ok ? 200 : 503, { status: ok ? 'ok' : 'unavailable', checks });
      },
      () => reply(503, { status: 'unavailable' }),
    );
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, () => resolve(server));
  });
}
