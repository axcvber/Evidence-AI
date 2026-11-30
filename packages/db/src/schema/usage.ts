import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgPolicy,
  pgTable,
  text,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt } from './columns.js';
import { appRole, currentTenantId } from './rls.js';
import { tenants } from './tenants.js';
import { users } from './users.js';

/**
 * One paid AI call (embedding, chat, rerank, judge): what it cost and how long it took. The
 * monthly cost limit is the sum of these. Append-only like audit_log: the app role may read
 * and insert, and UPDATE/DELETE are revoked in the migration, so spend can't be rewritten.
 */
export const usageEvents = pgTable(
  'usage_events',
  {
    id: bigint({ mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    /** Who caused the call; null for system work. */
    userId: uuid().references(() => users.id, { onDelete: 'set null' }),
    /** What the call was for, e.g. `ingest.embed`. */
    operation: text().notNull(),
    provider: text().notNull(),
    model: text().notNull(),
    inputTokens: integer().notNull().default(0),
    outputTokens: integer().notNull().default(0),
    costUsd: numeric({ precision: 12, scale: 6 }).notNull(),
    latencyMs: integer().notNull(),
    metadata: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [
    index('usage_events_tenant_created_idx').on(t.tenantId, t.createdAt.desc()),
    check('usage_events_cost_non_negative', sql`${t.costUsd} >= 0`),
    check(
      'usage_events_counts_non_negative',
      sql`${t.inputTokens} >= 0 and ${t.outputTokens} >= 0 and ${t.latencyMs} >= 0`,
    ),
    pgPolicy('tenant_read', {
      for: 'select',
      to: appRole,
      using: sql`${t.tenantId} = ${currentTenantId}`,
    }),
    pgPolicy('tenant_append', {
      for: 'insert',
      to: appRole,
      withCheck: sql`${t.tenantId} = ${currentTenantId}`,
    }),
  ],
);

export type UsageEvent = typeof usageEvents.$inferSelect;
export type NewUsageEvent = typeof usageEvents.$inferInsert;
