import { ROUTES, SITE_ACCESS_COOKIE, verifySiteAccess, withQuery } from '@evidence/shared';
import { NextResponse, type NextRequest } from 'next/server';
import { getServerEnv } from './env';
import { contentSecurityPolicy, createNonce } from './lib/csp';

// Better Auth's session cookie (`__Secure-` prefixed when cookies are secure, in production).
const SESSION_COOKIES = ['evidence.session_token', '__Secure-evidence.session_token'];

// Pages that need a signed-in user, with everything under them.
const SIGNED_IN_ROOTS = ['/w', ROUTES.ONBOARDING, ROUTES.ACCOUNT.ROOT, ROUTES.INVITATIONS];

/** The web app's health check (app/healthz): open to Dokploy without the access cookie. */
const HEALTH_PATH = '/healthz';

const needsSession = (path: string) =>
  SIGNED_IN_ROOTS.some((root) => path === root || path.startsWith(`${root}/`));

/**
 * Runs before every page: the redirects below, then the page's Content-Security-Policy with a
 * fresh nonce (on the request, so Next stamps the nonce on its scripts, and on the response).
 *
 * Optimistic redirects only, before any page renders:
 * - the site access gate: without a correctly signed access cookie, every page goes to the
 *   access page (the API checks the cookie's code is still active on every request);
 * - pages that need a session go to sign-in without a session cookie.
 * Neither authorizes anything; the API checks the session on every request.
 */
export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const here = `${pathname}${search}`;
  if (pathname === HEALTH_PATH) return NextResponse.next();
  const env = getServerEnv();

  if (env.SITE_ACCESS_ENABLED && pathname !== ROUTES.SITE_ACCESS) {
    const cookie = request.cookies.get(SITE_ACCESS_COOKIE)?.value;
    if (!(await verifySiteAccess(cookie, env.SITE_ACCESS_SECRET ?? ''))) {
      const next = pathname === ROUTES.HOME ? {} : { next: here };
      return NextResponse.redirect(new URL(withQuery(ROUTES.SITE_ACCESS, next), request.url));
    }
  }

  const hasSession = SESSION_COOKIES.some((name) => request.cookies.has(name));
  if (!needsSession(pathname) || hasSession) return withCsp(request, env);

  const login = new URL(ROUTES.LOGIN, request.url);
  login.searchParams.set('next', here);
  return NextResponse.redirect(login);
}

function withCsp(request: NextRequest, env: ReturnType<typeof getServerEnv>): NextResponse {
  const csp = contentSecurityPolicy(createNonce(), {
    dev: env.NODE_ENV === 'development',
    uploadOrigin: env.UPLOAD_ORIGIN,
  });
  const headers = new Headers(request.headers);
  headers.set('Content-Security-Policy', csp);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set('Content-Security-Policy', csp);
  return response;
}

// Literal strings: Next.js reads the matcher at build time. Every page; not Next's own files,
// files with an extension (icons, robots.txt) or /api/*, which the API gates itself (and which
// returns JSON, so needs no CSP).
export const config = {
  matcher: ['/((?!api/|_next/|.*\\..*).*)'],
};
