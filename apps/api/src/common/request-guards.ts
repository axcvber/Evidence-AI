import type { IncomingMessage, ServerResponse } from 'node:http';
import type { RequestWithId } from './request-id.js';

// Plain middlewares that run before Better Auth and every Nest route (configureApp), so they
// cover /api/auth/* too.

type Middleware = (req: RequestWithId, res: ServerResponse, next: () => void) => void;

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** Largest body Better Auth gets (it reads the raw body itself, before our 1 MB JSON parser). */
export const AUTH_MAX_BODY_BYTES = 64 * 1024;

function refuse(
  req: RequestWithId,
  res: ServerResponse,
  status: number,
  code: string,
  message: string,
): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify({ statusCode: status, code, message, requestId: req.requestId }));
}

/**
 * Headers for every API response: JSON for one user, never cached by anything in between, never
 * sniffed into another type. Routes that set their own Cache-Control keep it.
 */
export const securityHeadersMiddleware: Middleware = (_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
  next();
};

/**
 * Refuses state-changing requests a browser sent from another site: an Origin that isn't the
 * app's, or `Sec-Fetch-Site: cross-site`. Requests with neither header (the web server's own
 * calls, scripts) pass: they can't carry a visitor's cookies. On top of the SameSite=Lax session
 * cookie and Better Auth's own origin check, and it covers every route.
 */
export function crossSiteRequestMiddleware(appOrigin: string): Middleware {
  const allowed = new URL(appOrigin).origin;
  return (req, res, next) => {
    if (!UNSAFE_METHODS.has(req.method ?? '')) {
      next();
      return;
    }
    const origin = req.headers.origin;
    const site = req.headers['sec-fetch-site'];
    if ((origin !== undefined && origin !== allowed) || site === 'cross-site') {
      refuse(req, res, 403, 'CROSS_SITE_REQUEST', 'Requests from other sites are not allowed.');
      return;
    }
    next();
  };
}

/** Refuses Better Auth requests whose declared body is larger than AUTH_MAX_BODY_BYTES. */
export const authBodyLimitMiddleware: Middleware = (
  req: IncomingMessage & RequestWithId,
  res,
  next,
) => {
  const length = Number(req.headers['content-length'] ?? 0);
  if (length > AUTH_MAX_BODY_BYTES) {
    refuse(req, res, 413, 'PAYLOAD_TOO_LARGE', 'The request is too large.');
    return;
  }
  next();
};
