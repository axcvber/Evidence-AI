import { Database, memberships, tenants, users } from '@evidence/db';
import type { WorkspaceRole } from '@evidence/shared';
import { and, eq } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import { Auth, createAuth } from '../auth/better-auth/auth.js';
import type { ApiEnv } from '../env.js';

// Accounts for the seed scripts, created through Better Auth (real password hashes, its own
// hooks) and marked verified; no emails are sent. Every helper is idempotent.

/** Better Auth as the seeds use it: no emails, no rate limits, no social providers. */
export function createSeedAuth(env: ApiEnv, db: Database, redis: Redis): Auth {
  return createAuth({
    db,
    secret: env.BETTER_AUTH_SECRET,
    baseUrl: env.BETTER_AUTH_URL,
    emailSender: { send: () => Promise.resolve() },
    secureCookies: false,
    redis,
    redisKeyPrefix: env.AUTH_REDIS_KEY_PREFIX,
    rateLimit: false,
    openApiReference: false,
    clientIp: { header: 'x-forwarded-for' },
    socialProviders: {},
  });
}

export interface SeedAccounts {
  auth: Auth;
  /** Connected as evidence_auth, which owns the auth tables. */
  authDb: Database;
}

/** The user's id; created with `password` if missing, and marked verified either way. */
export async function ensureUser(
  { auth, authDb }: SeedAccounts,
  person: { email: string; name: string },
  password: string,
): Promise<string> {
  let [user] = await authDb
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, person.email));
  if (!user) {
    const created = await auth.api.signUpEmail({
      body: { name: person.name, email: person.email, password },
    });
    user = { id: created.user.id };
  }
  await authDb.update(users).set({ emailVerified: true }).where(eq(users.id, user.id));
  return user.id;
}

/** The workspace's id; created with `ownerId` as its owner if no workspace has the slug. */
export async function ensureWorkspace(
  { auth, authDb }: SeedAccounts,
  workspace: { slug: string; name: string },
  ownerId: string,
): Promise<string> {
  const [tenant] = await authDb
    .select({ id: tenants.id })
    .from(tenants)
    .where(eq(tenants.slug, workspace.slug));
  if (tenant) return tenant.id;
  const created = await auth.api.createOrganization({
    body: { name: workspace.name, slug: workspace.slug, userId: ownerId },
  });
  return created.id;
}

/** Makes the user a member with exactly `role` (added, or their role reset). */
export async function ensureMember(
  { auth, authDb }: SeedAccounts,
  tenantId: string,
  userId: string,
  role: Exclude<WorkspaceRole, 'owner'>,
): Promise<void> {
  const [existing] = await authDb
    .select({ id: memberships.id })
    .from(memberships)
    .where(and(eq(memberships.tenantId, tenantId), eq(memberships.userId, userId)));
  if (existing) {
    await authDb.update(memberships).set({ role }).where(eq(memberships.id, existing.id));
  } else {
    await auth.api.addMember({ body: { userId, role, organizationId: tenantId } });
  }
}
