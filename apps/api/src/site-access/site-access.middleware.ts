import type { ServerResponse } from 'node:http';
import { SITE_ACCESS_HEADER, SITE_ACCESS_REQUIRED, siteAccessEndpoints } from '@evidence/shared';
import { Logger } from '@nestjs/common';
import type { RequestWithId } from '../common/request-id.js';
import type { SiteAccessService } from './site-access.service.js';

const ENTER_PATH = `/api${siteAccessEndpoints.enter.path}`;
const logger = new Logger('SiteAccess');

/** Requests that never need the cookie: entering a code, and the platform's health checks. */
function exempt(method: string | undefined, path: string): boolean {
  if (method === 'POST' && path === ENTER_PATH) return true;
  return path === '/api/health' || path.startsWith('/api/health/');
}

function refuse(
  req: RequestWithId,
  res: ServerResponse,
  status: number,
  body: { code: string; message: string },
  clearCookie?: string,
): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader(SITE_ACCESS_HEADER, 'required');
  if (clearCookie) res.setHeader('Set-Cookie', clearCookie);
  res.end(JSON.stringify({ statusCode: status, ...body, requestId: req.requestId }));
}

/**
 * Runs before Better Auth and every Nest route (configureApp): without the cookie of an active
 * code, nothing but the exempt paths answers. A refusal clears the cookie, so the web app's
 * next page load goes to the access page.
 */
export function siteAccessMiddleware(gate: SiteAccessService) {
  return (req: RequestWithId, res: ServerResponse, next: () => void): void => {
    const path = (req.url ?? '/').split('?')[0] ?? '/';
    if (!gate.enabled || exempt(req.method, path)) {
      next();
      return;
    }
    gate.admits(req).then(
      (admitted) => {
        if (admitted) next();
        else
          refuse(
            req,
            res,
            403,
            { code: SITE_ACCESS_REQUIRED, message: 'Enter an access code to use this site.' },
            gate.clearCookie(),
          );
      },
      (error: unknown) => {
        // Fail closed: if the codes can't be read, nothing gets through.
        logger.error(
          `Site access check failed [request ${req.requestId ?? 'unknown'}]`,
          error instanceof Error ? error.stack : String(error),
        );
        refuse(req, res, 503, {
          code: 'SITE_ACCESS_UNAVAILABLE',
          message: "Access can't be checked right now. Try again in a moment.",
        });
      },
    );
  };
}
