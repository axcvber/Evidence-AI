import 'server-only';

import { ROUTES, SessionData, sessionDataSchema } from '@evidence/shared';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { getServerEnv } from '@/env';
import { apiUnavailable } from '@/lib/api/api-unavailable';
import { forwardedHeaders } from '@/lib/api/forwarded-headers';
import { authClient } from '@/lib/auth-client';

/**
 * The session in Server Components: Better Auth's getSession with the visitor's cookies, as the
 * Better Auth FAQ shows for using the client on the server. Better Auth runs in the API, so the
 * call goes straight to API_URL. Same response as `authClient.useSession()` in the browser.
 * Cached per request, so a layout and its page share one call.
 */
export const getServerSession = cache(async (): Promise<SessionData | null> => {
  const apiUrl = getServerEnv().API_URL;
  const { data, error } = await authClient
    .getSession({
      fetchOptions: { baseURL: `${apiUrl}/api/auth`, headers: await forwardedHeaders() },
    })
    .catch((cause: unknown) => {
      // fetch itself failed: the API isn't running or is restarting.
      throw apiUnavailable(apiUrl, cause);
    });
  // get-session is open to anyone, so a 403 is the site access gate: the visitor's code was
  // revoked or expired after the proxy let the page through.
  if (error?.status === 403) redirect(ROUTES.SITE_ACCESS);
  if (error) throw new Error(`Could not load the session: ${error.status} ${error.message ?? ''}`);
  // get-session answers null when signed out, although the client's type doesn't say so.
  return sessionDataSchema.nullable().parse(data);
});
