import type { SessionData } from '@evidence/shared';
import type { BetterAuthOptions } from 'better-auth';
import { customSessionClient, organizationClient } from 'better-auth/client/plugins';
import type { customSession } from 'better-auth/plugins';
import { createAuthClient } from 'better-auth/react';
import { accessControl, workspaceRoles } from '@/lib/access-control';

// The API's customSession response type. The web can't import the API's `auth` object, so it
// comes from the shared SessionData schema, which the API validates every response against.
interface ApiAuth {
  options: BetterAuthOptions & { plugins: [ReturnType<typeof customSession<SessionData>>] };
}

// The one Better Auth client, for Client and Server Components. In the browser it calls
// same-origin /api/auth (proxied to the API); on the server see getServerSession.
export const authClient = createAuthClient({
  plugins: [
    organizationClient({ ac: accessControl, roles: workspaceRoles }),
    customSessionClient<ApiAuth>(),
  ],
});
