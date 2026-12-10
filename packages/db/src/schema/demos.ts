import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt } from './columns.js';
import { authFullAccessPolicy } from './rls.js';

/** The persona accounts of a demo workspace (or of the template it is cloned from). */
export interface DemoPersonaIds {
  owner: string;
  hr: string;
  engineering: string;
}

// User demo workspaces (PHASES 5.6): the template and every demo cloned from it, managed from
// the command line (`pnpm demo:*`) and expired by the API's daily job. Like site_access_codes,
// an operator record, not tenant data: only the auth role reads it (migration 0019 revokes the
// app role's default access). No foreign key to tenants on purpose: the row outlives its
// workspace while a revoke deletes the workspace, its files and its accounts, so a revoke
// that stops halfway can be run again.
export const demoWorkspaces = pgTable(
  'demo_workspaces',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid().notNull().unique(),
    /** Who the demo is for (`--user`); one demo per user at a time. */
    userLabel: text().notNull().unique(),
    slug: text().notNull().unique(),
    personaUserIds: jsonb().$type<DemoPersonaIds>().notNull(),
    /** The site access code issued with the demo; null for the template. */
    accessCodeLabel: text(),
    isTemplate: boolean().notNull().default(false),
    /** Null for the template, which never expires. */
    expiresAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('demo_workspaces_one_template')
      .on(t.isTemplate)
      .where(sql`${t.isTemplate}`),
    check(
      'demo_workspaces_template_shape',
      sql`${t.isTemplate} = (${t.expiresAt} is null) and ${t.isTemplate} = (${t.accessCodeLabel} is null)`,
    ),
    authFullAccessPolicy(),
  ],
);

export type DemoWorkspace = typeof demoWorkspaces.$inferSelect;
