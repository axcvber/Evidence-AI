import type { ServerResponse } from 'node:http';
import { Logger } from '@nestjs/common';
import { requestContext } from './logger.js';
import type { RequestWithId } from './request-id.js';

const logger = new Logger('Access');

/**
 * One line per request once its response is sent: method, path (never the query string, which
 * can hold a question or a token), status and duration. Health checks are left out.
 */
export function accessLogMiddleware(req: RequestWithId, res: ServerResponse, next: () => void) {
  const path = (req.url ?? '/').split('?')[0] ?? '/';
  if (path === '/api/health' || path.startsWith('/api/health/')) {
    next();
    return;
  }
  const started = process.hrtime.bigint();
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    const line = `${req.method ?? '?'} ${path} ${String(res.statusCode)} ${ms.toFixed(0)}ms`;
    // 'finish' fires outside the request's async context: give the line its ID explicitly.
    requestContext.run({ requestId: req.requestId ?? 'unknown' }, () => logger.log(line));
  });
  next();
}
