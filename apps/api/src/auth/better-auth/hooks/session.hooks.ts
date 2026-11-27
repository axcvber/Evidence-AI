import type { Database } from '@evidence/db';
import type { BetterAuthOptions } from 'better-auth';
import { defaultActiveWorkspace } from '../../session/active-workspace.js';

/** Better Auth's database hooks (`databaseHooks`): run around its own writes. */
export function sessionDatabaseHooks(db: Database): BetterAuthOptions['databaseHooks'] {
  return {
    session: {
      create: {
        // New sessions start in one of the user's workspaces instead of none (see
        // defaultActiveWorkspace). AuthGuard still re-checks the membership on every request.
        before: async (session, ctx) => {
          const current = ctx?.context.session?.session as
            { userId: string; activeOrganizationId?: string | null } | undefined;
          const existing = (session as { activeOrganizationId?: string | null })
            .activeOrganizationId;
          if (existing) return undefined;
          const preferred =
            current?.userId === session.userId ? current.activeOrganizationId : null;
          const activeOrganizationId = await defaultActiveWorkspace(db, session.userId, preferred);
          return activeOrganizationId ? { data: { ...session, activeOrganizationId } } : undefined;
        },
      },
    },
  };
}
