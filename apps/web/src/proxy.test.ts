import { SITE_ACCESS_COOKIE, signSiteAccess } from '@evidence/shared';
import { NextRequest } from 'next/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';

const SECRET = 'proxy-test-site-access-secret-32-characters';
const CODE_ID = '0b5c3c2e-7f1a-4c55-9d1e-2a7b8c9d0e1f';

let proxy: (request: NextRequest) => Promise<Response>;

beforeAll(async () => {
  vi.stubEnv('API_URL', 'http://localhost:4000');
  vi.stubEnv('SITE_ACCESS_ENABLED', 'true');
  vi.stubEnv('SITE_ACCESS_SECRET', SECRET);
  vi.stubEnv('UPLOAD_ORIGIN', 'https://uploads.example.com/bucket');
  ({ proxy } = await import('./proxy'));
});

const visit = (path: string, cookies: Record<string, string> = {}) =>
  proxy(
    new NextRequest(`http://localhost:3000${path}`, {
      headers: {
        cookie: Object.entries(cookies)
          .map(([name, value]) => `${name}=${value}`)
          .join('; '),
      },
    }),
  );

const location = (response: Response) => {
  const url = response.headers.get('location');
  return url ? new URL(url).pathname + new URL(url).search : null;
};

describe('proxy', () => {
  it('sends a visitor without the access cookie to the access page, remembering the page', async () => {
    expect(location(await visit('/w/acme/ask?c=1'))).toBe(
      `/access?next=${encodeURIComponent('/w/acme/ask?c=1')}`,
    );
    expect(location(await visit('/login'))).toBe(`/access?next=${encodeURIComponent('/login')}`);
    // The way into the app goes to the access page without a `next`.
    expect(location(await visit('/app'))).toBe('/access');
  });

  it('lets anyone see the landing page and the access page without the cookie', async () => {
    expect(location(await visit('/'))).toBeNull();
    expect(location(await visit('/access'))).toBeNull();
  });

  it('refuses a cookie signed with another secret', async () => {
    const forged = await signSiteAccess(CODE_ID, `${SECRET}-other`);
    expect(location(await visit('/login', { [SITE_ACCESS_COOKIE]: forged }))).toMatch(/^\/access/);
  });

  it('lets the health check through without the access cookie', async () => {
    expect(location(await visit('/healthz'))).toBeNull();
  });

  it('lets the access page itself through', async () => {
    expect(location(await visit('/access?next=/login'))).toBeNull();
  });

  it('behind the gate, still sends signed-out visitors of app pages to sign-in', async () => {
    const access = { [SITE_ACCESS_COOKIE]: await signSiteAccess(CODE_ID, SECRET) };
    expect(location(await visit('/login', access))).toBeNull();
    expect(location(await visit('/w/acme', access))).toBe(
      `/login?next=${encodeURIComponent('/w/acme')}`,
    );
    expect(
      location(await visit('/w/acme', { ...access, 'evidence.session_token': 'x' })),
    ).toBeNull();
  });

  it('gives every page a Content-Security-Policy with a fresh nonce', async () => {
    const access = { [SITE_ACCESS_COOKIE]: await signSiteAccess(CODE_ID, SECRET) };
    const csp = async () => (await visit('/login', access)).headers.get('content-security-policy');
    const first = await csp();
    const second = await csp();
    expect(first).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]{24}' 'strict-dynamic'/);
    expect(first).toContain("connect-src 'self' https://uploads.example.com;");
    expect(first).toContain("frame-ancestors 'none'");
    expect(/script-src ([^;]*)/.exec(first ?? '')?.[1]).not.toMatch(/unsafe-inline|unsafe-eval/);
    expect(second).not.toBe(first);
  });
});
