import 'server-only';

import { cookies, headers } from 'next/headers';

/**
 * Headers for the web server's own calls to the API: the visitor's cookies (their session and
 * site access) and the client address the request came with, so the API's per-IP limits count
 * the visitor, not the web server. The API reads X-Forwarded-For right to left, skipping its
 * TRUSTED_PROXIES, so a forged value only adds addresses it ignores.
 */
export async function forwardedHeaders(): Promise<Record<string, string>> {
  const forwardedFor = (await headers()).get('x-forwarded-for');
  return {
    cookie: (await cookies()).toString(),
    ...(forwardedFor && { 'x-forwarded-for': forwardedFor }),
  };
}
