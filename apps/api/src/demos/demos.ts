import { randomBytes } from 'node:crypto';
import type { Database, DemoPersonaIds, DemoWorkspace } from '@evidence/db';
import { demoWorkspaces, tenants, withTenantContext } from '@evidence/db';
import { usageMonthOf, usageMonthRange } from '@evidence/shared';
import { and, asc, eq, isNotNull, lte, sql } from 'drizzle-orm';
import type { Auth } from '../auth/better-auth/auth.js';
import { ensureMember, ensureUser } from '../scripts/seed-accounts.js';
import { addAccessCode, revokeAccessCode } from '../site-access/access-codes.js';
import { ObjectStorage } from '../storage/object-storage.js';
import { cloneWorkspace, type CloneResult } from './clone-workspace.js';

// User demo workspaces (PHASES 5.6). A demo is a copy of the template workspace with three
// persona accounts of its own and a site access code, both valid until the demo expires (2
// days unless --days says otherwise). Issuing copies data (no AI call); revoking, by hand or
// by the API's daily expiry job, deletes the workspace, its files, its accounts and its code.
// To give someone more time, issue them a new demo.

export const DEFAULT_DEMO_DAYS = 2;
export const MAX_DEMO_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * What the demo's pages show (documents and passages, chats with citations and feedback, eval
 * runs and results, shared answers, the audit log): a copy without any of them is refused.
 * Usage is the exception: it starts empty and fills as the user asks.
 */
const PAGE_TABLES = [
  'documents',
  'chunks',
  'conversations',
  'messages',
  'citations',
  'feedback',
  'eval_runs',
  'eval_results',
  'eval_candidates',
  'audit_log',
] as const;

/** The template's personas and the names every demo's personas get. */
export const DEMO_PERSONAS = {
  owner: { name: 'Ada Admin', role: 'owner', groups: '—' },
  hr: { name: 'Holly HR', role: 'editor', groups: 'HR' },
  engineering: { name: 'Eli Engineer', role: 'editor', groups: 'Engineering' },
} as const;

export type PersonaName = keyof typeof DEMO_PERSONAS;
const PERSONA_NAMES = Object.keys(DEMO_PERSONAS) as PersonaName[];

/** Emails on the reserved `.example` domain: nothing is ever sent to them. */
export const personaEmail = (persona: PersonaName, slug: string) =>
  `${persona}.${slug}@demo.example`;

export interface DemoDeps {
  /** As evidence_app: the clone and spend, in tenant transactions. */
  db: Database;
  /** As evidence_auth: accounts, workspaces, access codes and demo_workspaces. */
  authDb: Database;
  auth: Auth;
  storage: ObjectStorage;
}

export class DemoError extends Error {
  override readonly name = 'DemoError';
}

export interface IssuedDemo {
  user: string;
  workspace: { name: string; slug: string };
  expiresAt: Date;
  accessCode: string;
  logins: { persona: PersonaName; email: string; password: string }[];
  copied: CloneResult;
}

export async function findTemplate(authDb: Database): Promise<DemoWorkspace | undefined> {
  const [row] = await authDb
    .select()
    .from(demoWorkspaces)
    .where(eq(demoWorkspaces.isTemplate, true));
  return row;
}

/** Creates the demo for `user`: workspace, personas, access code, then the template's data. */
export async function issueDemo(
  deps: DemoDeps,
  input: { user: string; days?: number },
  now = new Date(),
): Promise<IssuedDemo> {
  const user = input.user.trim();
  if (!user || user.length > 80) throw new DemoError('--user takes a name of 1 to 80 characters');
  const days = input.days ?? DEFAULT_DEMO_DAYS;
  if (!Number.isInteger(days) || days < 1 || days > MAX_DEMO_DAYS) {
    throw new DemoError(`--days takes a whole number from 1 to ${String(MAX_DEMO_DAYS)}`);
  }
  const template = await findTemplate(deps.authDb);
  if (!template) throw new DemoError('There is no demo template yet: run pnpm demo:template');

  const [existing] = await deps.authDb
    .select()
    .from(demoWorkspaces)
    .where(eq(demoWorkspaces.userLabel, user));
  if (existing) {
    if (existing.expiresAt && existing.expiresAt > now) {
      throw new DemoError(
        `${user} already has a demo until ${existing.expiresAt.toISOString()}; revoke it first`,
      );
    }
    // Expired but not cleaned up yet: clean it up now.
    await deleteDemo(deps, existing);
  }

  const slug = `demo-${slugify(user)}-${randomBytes(3).toString('hex')}`;
  const workspace = { name: `${user} demo`, slug };
  const expiresAt = new Date(now.getTime() + days * DAY_MS);
  const logins = PERSONA_NAMES.map((persona) => ({
    persona,
    email: personaEmail(persona, slug),
    password: randomBytes(18).toString('base64url'),
  }));
  const personas = await createPersonas(deps, workspace, logins);
  const accessCodeLabel = `demo-${slug}`;
  const [row] = await deps.authDb
    .insert(demoWorkspaces)
    .values({
      tenantId: personas.tenantId,
      userLabel: user,
      slug,
      personaUserIds: personas.ids,
      accessCodeLabel,
      expiresAt,
    })
    .returning();
  if (!row) throw new Error('The demo was not recorded');

  try {
    const { code } = await addAccessCode(deps.authDb, { label: accessCodeLabel, days });
    const copied = await cloneWorkspace(
      deps.db,
      deps.storage,
      { tenantId: template.tenantId, personas: template.personaUserIds },
      { tenantId: personas.tenantId, personas: personas.ids },
      now,
    );
    const empty = PAGE_TABLES.filter((table) => !copied.rows[table]);
    if (empty.length > 0) {
      throw new DemoError(
        `The template has nothing in ${empty.join(', ')}, so some demo pages would be empty: rebuild it with pnpm demo:template --refresh`,
      );
    }
    return { user, workspace, expiresAt, accessCode: code, logins, copied };
  } catch (error) {
    // A failed issue leaves nothing behind: no workspace, files, accounts or code.
    await deleteDemo(deps, row);
    throw error;
  }
}

/** Revokes `user`'s demo now; false when they have none. */
export async function revokeDemo(deps: DemoDeps, user: string): Promise<boolean> {
  const [row] = await deps.authDb
    .select()
    .from(demoWorkspaces)
    .where(and(eq(demoWorkspaces.userLabel, user.trim()), eq(demoWorkspaces.isTemplate, false)));
  if (!row) return false;
  await deleteDemo(deps, row);
  return true;
}

/** Deletes every demo past its expiry; returns their users. */
export async function expireDemos(deps: DemoDeps, now = new Date()): Promise<string[]> {
  const expired = await deps.authDb
    .select()
    .from(demoWorkspaces)
    .where(and(isNotNull(demoWorkspaces.expiresAt), lte(demoWorkspaces.expiresAt, now)));
  for (const row of expired) await deleteDemo(deps, row);
  return expired.map((row) => row.userLabel);
}

/**
 * Deletes a demo (or the template) completely. Each step can run again, so a deletion that
 * stopped halfway is finished by the next revoke or expiry run; the record goes last.
 */
export async function deleteDemo(deps: DemoDeps, row: DemoWorkspace): Promise<void> {
  if (row.accessCodeLabel) await revokeAccessCode(deps.authDb, row.accessCodeLabel);
  await deps.storage.deletePrefix(`tenants/${row.tenantId}/`);
  // Every tenant table cascades from the workspace (conversations through its memberships).
  await deps.authDb.delete(tenants).where(eq(tenants.id, row.tenantId));
  const context = await deps.auth.$context;
  const personas: DemoPersonaIds = row.personaUserIds;
  for (const userId of [personas.owner, personas.hr, personas.engineering]) {
    // Sessions live in Redis too: the adapter removes them there and in Postgres.
    await context.internalAdapter.deleteUserSessions(userId);
    await context.internalAdapter.deleteUser(userId);
  }
  await deps.authDb.delete(demoWorkspaces).where(eq(demoWorkspaces.id, row.id));
}

export interface DemoSummary {
  user: string;
  workspace: string;
  slug: string;
  createdAt: Date;
  expiresAt: Date | null;
  status: 'template' | 'active' | 'expired';
  spentThisMonthUsd: number;
}

export async function listDemos(deps: DemoDeps, now = new Date()): Promise<DemoSummary[]> {
  const rows = await deps.authDb
    .select({ demo: demoWorkspaces, name: tenants.name })
    .from(demoWorkspaces)
    .leftJoin(tenants, eq(tenants.id, demoWorkspaces.tenantId))
    .orderBy(asc(demoWorkspaces.createdAt));
  const { from } = usageMonthRange(usageMonthOf(now));
  const summaries: DemoSummary[] = [];
  for (const { demo, name } of rows) {
    const spent = await withTenantContext(deps.db, { tenantId: demo.tenantId }, (tx) =>
      tx.execute<{ cost: string }>(
        sql`select coalesce(sum(cost_usd), 0)::text as cost from usage_events where created_at >= ${from}`,
      ),
    );
    summaries.push({
      user: demo.userLabel,
      workspace: name ?? '(deleted)',
      slug: demo.slug,
      createdAt: demo.createdAt,
      expiresAt: demo.expiresAt,
      status: demo.isTemplate
        ? 'template'
        : demo.expiresAt && demo.expiresAt <= now
          ? 'expired'
          : 'active',
      spentThisMonthUsd: Number(spent.rows[0]?.cost ?? 0),
    });
  }
  return summaries;
}

/** Records a workspace as the template (`pnpm demo:template`). */
export async function registerTemplate(
  authDb: Database,
  template: { tenantId: string; slug: string; personas: DemoPersonaIds },
): Promise<void> {
  await authDb.insert(demoWorkspaces).values({
    tenantId: template.tenantId,
    userLabel: 'Demo template',
    slug: template.slug,
    personaUserIds: template.personas,
    isTemplate: true,
  });
}

/** Persona accounts (verified, generated passwords) and their workspace. */
async function createPersonas(
  deps: DemoDeps,
  workspace: { name: string; slug: string },
  logins: { persona: PersonaName; email: string; password: string }[],
): Promise<{ tenantId: string; ids: DemoPersonaIds }> {
  const ids = {} as DemoPersonaIds;
  for (const login of logins) {
    ids[login.persona] = await ensureUser(
      deps,
      { email: login.email, name: DEMO_PERSONAS[login.persona].name },
      login.password,
    );
  }
  const created = await deps.auth.api.createOrganization({
    body: { name: workspace.name, slug: workspace.slug, userId: ids.owner },
  });
  await ensureMember(deps, created.id, ids.hr, 'editor');
  await ensureMember(deps, created.id, ids.engineering, 'editor');
  return { tenantId: created.id, ids };
}

/** "Jane O'Neil & Co" → "jane-o-neil-co", at most 30 characters. */
export function slugify(value: string): string {
  const slug = value
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 30)
    .replace(/-+$/, '');
  return slug || 'user';
}
