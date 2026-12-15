import 'server-only';

import { getServerEnv } from '@/env';
import { forwardedHeaders } from '@/lib/api/forwarded-headers';

/**
 * `fetchOptions` for calling Better Auth with `authClient` on the server, as the Better Auth FAQ
 * shows: straight to the API (it runs Better Auth), with the visitor's cookies and address.
 */
export async function serverAuthFetchOptions() {
  return {
    baseURL: `${getServerEnv().API_URL}/api/auth`,
    headers: await forwardedHeaders(),
  };
}
