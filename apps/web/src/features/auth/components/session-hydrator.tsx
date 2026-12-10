'use client';

import type { SessionData } from '@evidence/shared';
import { authClient } from '@/lib/auth-client';

/**
 * Seeds `authClient.useSession()` in the browser with the session the server already loaded
 * (Better Auth's hydrateSession), so client components start from the same answer as the
 * Server Component that rendered them, without a loading state or a second request. Better
 * Auth ignores it on the server and once the browser already has a session; later changes
 * (sign-out, switching workspace) refetch through Better Auth's own session signals.
 * Render it before the components that read the session.
 */
export function SessionHydrator({ session }: { session: SessionData | null }) {
  authClient.hydrateSession(session);
  return null;
}
