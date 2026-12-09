import type { NextConfig } from 'next';
import { getServerEnv } from './src/env';

// Next loads apps/web/.env.local itself; fail fast here if anything is missing or malformed.
const env = getServerEnv();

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
  transpilePackages: ['@evidence/shared'],
  poweredByHeader: false,
  // The browser only ever talks to this origin. /api/* (including Better Auth at /api/auth)
  // is proxied to the API, so the session cookie is first-party and no CORS is needed.
  rewrites() {
    return Promise.resolve([{ source: '/api/:path*', destination: `${env.API_URL}/api/:path*` }]);
  },
  headers() {
    return Promise.resolve([{ source: '/:path*', headers: securityHeaders }]);
  },
};

export default nextConfig;
