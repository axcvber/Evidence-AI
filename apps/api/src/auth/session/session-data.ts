import { Database, memberships, tenants } from '@evidence/db';
import { ActiveWorkspace, SessionData, sessionDataSchema } from '@evidence/shared';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';

interface BetterAuthSession {
  user: { id: string };
  // activeOrganizationId comes from the organization plugin; Better Auth doesn't type it here.
  session: { id: string; activeOrganizationId?: string | null };
}

/**
 * The response of Better Auth's get-session, built by the `customSession` plugin on every call
 * (it is never cached): Better Auth's user and session, plus the active workspace with the
 * caller's role. The membership is re-read each time, so a removed or demoted member sees the
 * change on the next request, and a stale or forged active workspace yields
 * `activeWorkspace: null`. AuthGuard, Next.js Server Components and the browser all read this
 * same object. Runs as evidence_auth (auth tables only).
 */
export async function buildSessionData(
  db: Database,
  { user, session }: BetterAuthSession,
): Promise<SessionData> {
  // Anything that isn't a UUID can't be a workspace: no access, rather than a database error.
  const tenantId = z.uuid().safeParse(session.activeOrganizationId).data;
  // The schema also drops fields it doesn't list, such as the unverified activeOrganizationId.
  return sessionDataSchema.parse({
    user,
    session,
    activeWorkspace: tenantId ? await findActiveWorkspace(db, tenantId, user.id) : null,
  });
}

async function findActiveWorkspace(
  db: Database,
  tenantId: string,
  userId: string,
): Promise<ActiveWorkspace | null> {
  const [row] = await db
    .select({ id: tenants.id, name: tenants.name, slug: tenants.slug, role: memberships.role })
    .from(memberships)
    .innerJoin(tenants, eq(tenants.id, memberships.tenantId))
    .where(and(eq(memberships.tenantId, tenantId), eq(memberships.userId, userId)));
  return row ?? null;
}
