import 'server-only';

import { SessionData, sessionDataSchema } from '@evidence/shared';
import { cookies } from 'next/headers';
import { cache } from 'react';
import { getServerEnv } from '@/env';
import { authClient } from '@/lib/auth-client';

/**
 * The session in Server Components: Better Auth's getSession with the visitor's cookies, as the
 * Better Auth FAQ shows for using the client on the server. Better Auth runs in the API, so the
 * call goes straight to API_URL. Same response as `authClient.useSession()` in the browser.
 * Cached per request, so a layout and its page share one call.
 */
export const getServerSession = cache(async (): Promise<SessionData | null> => {
  const { data, error } = await authClient.getSession({
    fetchOptions: {
      baseURL: `${getServerEnv().API_URL}/api/auth`,
      headers: { cookie: (await cookies()).toString() },
    },
  });
  if (error) throw new Error(`Could not load the session: ${error.status} ${error.message ?? ''}`);
  // get-session answers null when signed out, although the client's type doesn't say so.
  return sessionDataSchema.nullable().parse(data);
});
