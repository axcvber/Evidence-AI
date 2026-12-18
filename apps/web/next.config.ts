import path from 'node:path';
import type { NextConfig } from 'next';
import { getBuildEnv } from './src/env';

// next.config is read when the app is built, and the result (rewrites, headers) is fixed in the
// build output: only what the build needs is read here, so a production image is built without
// secrets. Every server variable is checked when the server starts (src/instrumentation.ts).
const env = getBuildEnv();

// On every response, pages and files alike. The Content-Security-Policy is per request, with a
// nonce, so proxy.ts sets it.
const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
  ...(env.NODE_ENV === 'production'
    ? [{ key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' }]
    : []),
];

const nextConfig: NextConfig = {
  // A self-contained server (`.next/standalone`) for the production image (apps/web/Dockerfile).
  // Traced from the monorepo root, so workspace packages are included; `next build` runs in apps/web.
  output: 'standalone',
  outputFileTracingRoot: path.resolve(process.cwd(), '../..'),
  transpilePackages: ['@evidence/shared'],
  poweredByHeader: false,
  // The browser only ever talks to this origin. /api/* (including Better Auth at /api/auth)
  // is proxied to the API, so the session cookie is first-party and no CORS is needed. The
  // destination is fixed at build time: the production image is built with API_URL=http://evidence-api:4000.
  rewrites() {
    return Promise.resolve([{ source: '/api/:path*', destination: `${env.API_URL}/api/:path*` }]);
  },
  headers() {
    return Promise.resolve([{ source: '/:path*', headers: securityHeaders }]);
  },
};

export default nextConfig;
