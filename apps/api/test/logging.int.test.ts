import { Controller, Get } from '@nestjs/common';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Public } from '../src/auth/decorators/public.decorator.js';
import { JsonLogger, requestContext } from '../src/common/logger.js';
import { createTestApp, TestApp } from './support/app.js';

// Structured logs (PHASES 5.4): one JSON object per line, each written while handling a request
// carrying its request ID, so all of a request's lines can be found from the ID its response gave.

@Public()
@Controller('logging-test')
class CrashingController {
  @Get('crash')
  crash(): never {
    throw new Error('database exploded');
  }
}

let t: TestApp;
let lines: Record<string, unknown>[] = [];

/** Collects the JSON lines written to stdout and stderr (errors go to stderr). */
function captureStdout() {
  for (const stream of [process.stdout, process.stderr]) {
    vi.spyOn(stream, 'write').mockImplementation((chunk: unknown) => {
      for (const line of String(chunk).split('\n')) {
        if (line.startsWith('{')) lines.push(JSON.parse(line) as Record<string, unknown>);
      }
      return true;
    });
  }
}

beforeAll(async () => {
  t = await createTestApp({ logger: new JsonLogger(), controllers: [CrashingController] });
});

afterEach(() => {
  vi.restoreAllMocks();
  lines = [];
});

afterAll(async () => {
  await t.app.close();
});

/** Waits for the access line of a request (written once its response has finished). */
async function linesOf(requestId: string) {
  await vi.waitFor(() => {
    expect(lines.some((l) => l.requestId === requestId && l.context === 'Access')).toBe(true);
  });
  return lines.filter((l) => l.requestId === requestId);
}

describe('JsonLogger', () => {
  it('adds the request ID inside a request, and nothing outside one', () => {
    captureStdout();
    const logger = new JsonLogger();
    logger.log('outside', 'Test');
    requestContext.run({ requestId: 'req-123' }, () => logger.log('inside', 'Test'));
    expect(lines.map((l) => [l.message, l.requestId, l.level, l.context])).toEqual([
      ['outside', undefined, 'log', 'Test'],
      ['inside', 'req-123', 'log', 'Test'],
    ]);
  });
});

describe('request logs', () => {
  it('logs each request once, with its request ID, and never the query string', async () => {
    captureStdout();
    const res = await request(t.server).get('/api/collections?q=secret-question').expect(401);
    const requestId = String(res.headers['x-request-id']);
    const [access] = (await linesOf(requestId)).filter((l) => l.context === 'Access');
    expect(access?.message).toMatch(/^GET \/api\/collections 401 \d+ms$/);
    expect(JSON.stringify(lines)).not.toContain('secret-question');
  });

  it('gives a 500 the same request ID in its error line and in the response', async () => {
    captureStdout();
    const res = await request(t.server).get('/api/logging-test/crash').expect(500);
    const body = res.body as { requestId: string; message: string };
    expect(body.message).not.toContain('exploded');
    const ofRequest = await linesOf(body.requestId);
    const error = ofRequest.find((l) => l.level === 'error');
    expect(error).toMatchObject({ context: 'Http', requestId: body.requestId });
    expect(JSON.stringify(error)).toContain('database exploded');
  });

  it('leaves health checks out of the access log', async () => {
    captureStdout();
    const res = await request(t.server).get('/api/health').expect(200);
    await request(t.server).get('/api/collections').expect(401);
    await vi.waitFor(() => expect(lines.some((l) => l.context === 'Access')).toBe(true));
    expect(lines.some((l) => l.requestId === res.headers['x-request-id'])).toBe(false);
  });
});
