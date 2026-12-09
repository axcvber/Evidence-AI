import { IncomingMessage, ServerResponse } from 'node:http';
import { NestExpressApplication } from '@nestjs/platform-express';
import { toNodeHandler } from 'better-auth/node';
import { AUTH, AUTH_BASE_PATH } from './auth/auth.constants.js';
import type { Auth } from './auth/better-auth/auth.js';
import {
  authBodyLimitMiddleware,
  crossSiteRequestMiddleware,
  securityHeadersMiddleware,
} from './common/request-guards.js';
import { accessLogMiddleware } from './common/access-log.js';
import { requestIdMiddleware } from './common/request-id.js';
import { setupApiDocs } from './docs/api-docs.js';
import { siteAccessMiddleware } from './site-access/site-access.middleware.js';
import { SiteAccessService } from './site-access/site-access.service.js';

export const API_PREFIX = 'api';
export const KEEP_ALIVE_TIMEOUT_MS = 65_000;

/** The part of the Express app we use, typed without depending on express directly. */
interface RawRouter {
  all(path: string, handler: (req: IncomingMessage, res: ServerResponse) => unknown): void;
  disable(setting: string): void;
}

export interface ConfigureAppOptions {
  docs: boolean;
  /** The app's public origin (BETTER_AUTH_URL): the only Origin allowed on unsafe requests. */
  appOrigin: string;
}

/**
 * HTTP setup shared by main.ts and the integration tests. The app must be created with
 * `bodyParser: false`: Better Auth reads the raw request body, so its handler is mounted
 * before the JSON parser that the rest of the API uses.
 */
export function configureApp(app: NestExpressApplication, options: ConfigureAppOptions): void {
  const auth = app.get<Auth>(AUTH);
  // First, so Better Auth's routes get request IDs too.
  app.use(requestIdMiddleware);
  app.use(accessLogMiddleware);
  const router = app.getHttpAdapter().getInstance() as RawRouter;
  router.disable('x-powered-by');
  app.use(securityHeadersMiddleware);
  // Then cross-site requests, and the site access gate, before Better Auth and every route
  // (the gate lets health checks and POST /api/site-access through).
  app.use(crossSiteRequestMiddleware(options.appOrigin));
  app.use(siteAccessMiddleware(app.get(SiteAccessService)));
  app.use(AUTH_BASE_PATH, authBodyLimitMiddleware);
  router.all(`${AUTH_BASE_PATH}/*splat`, toNodeHandler(auth));
  app.useBodyParser('json', { limit: '1mb' });

  // Keep idle connections open longer than the proxy in front (the Next proxy locally, the
  // load balancer's 60s idle timeout in production). With Node's 5s default, the proxy can
  // reuse a connection the API is closing at that moment, and the request fails ECONNRESET.
  const server = app.getHttpServer() as { keepAliveTimeout: number; headersTimeout: number };
  server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS;
  server.headersTimeout = KEEP_ALIVE_TIMEOUT_MS + 1_000;

  app.setGlobalPrefix(API_PREFIX);
  app.enableShutdownHooks();
  if (options.docs) setupApiDocs(app);
}
