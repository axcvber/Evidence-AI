import type { EvalEvidence, EvalHistoryMessage } from '@evidence/shared';
import { evalCaseTypes } from '@evidence/shared';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, updatedAt } from './columns.js';
import { tenantIsolationPolicy } from './rls.js';
import { tenants } from './tenants.js';
import { users } from './users.js';

// Eval sets, their cases, and the runs that score them (PHASES 4.4–4.7). References include
// tenant_id (composite foreign keys), like the document tables. Evidence is stored as quotes,
// not chunk IDs (packages/shared/src/evals.ts says why).

export const evalCaseType = pgEnum('eval_case_type', evalCaseTypes);

export const evalRunStatus = pgEnum('eval_run_status', [
  'queued',
  'running',
  'completed',
  'failed',
]);

export const evalSets = pgTable(
  'eval_sets',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    description: text(),
    createdBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('eval_sets_tenant_name_unique').on(t.tenantId, t.name),
    unique('eval_sets_tenant_id_unique').on(t.tenantId, t.id),
    tenantIsolationPolicy(t.tenantId),
  ],
);

export const evalCases = pgTable(
  'eval_cases',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    evalSetId: uuid().notNull(),
    /** Order in the set (and in its file). */
    position: integer().notNull(),
    type: evalCaseType().notNull(),
    question: text().notNull(),
    history: jsonb().$type<EvalHistoryMessage[]>().notNull().default([]),
    evidence: jsonb().$type<EvalEvidence[]>().notNull().default([]),
    referenceAnswer: text(),
    /** Group names the asker is a member of; empty = a member in no group. */
    askAsGroups: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    smoke: boolean().notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    unique('eval_cases_tenant_id_unique').on(t.tenantId, t.id),
    unique('eval_cases_set_position_unique').on(t.evalSetId, t.position),
    foreignKey({
      name: 'eval_cases_set_fk',
      columns: [t.tenantId, t.evalSetId],
      foreignColumns: [evalSets.tenantId, evalSets.id],
    }).onDelete('cascade'),
    check('eval_cases_question_not_blank', sql`btrim(${t.question}) <> ''`),
    check(
      'eval_cases_evidence',
      sql`(${t.type} = 'unanswerable') = (jsonb_array_length(${t.evidence}) = 0)`,
    ),
    tenantIsolationPolicy(t.tenantId),
  ],
);

export const evalRuns = pgTable(
  'eval_runs',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    evalSetId: uuid().notNull(),
    status: evalRunStatus().notNull().default('queued'),
    /** What the run varied: model, rerank, hybrid, k, smoke cases only… */
    config: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    /** Summary metrics, once completed. */
    metrics: jsonb().$type<Record<string, unknown>>(),
    caseCount: integer().notNull().default(0),
    costUsd: numeric({ precision: 12, scale: 6 }).notNull().default('0'),
    /** Why the run failed, safe to show. */
    error: text(),
    createdBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    startedAt: timestamp({ withTimezone: true }),
    finishedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    unique('eval_runs_tenant_id_unique').on(t.tenantId, t.id),
    foreignKey({
      name: 'eval_runs_set_fk',
      columns: [t.tenantId, t.evalSetId],
      foreignColumns: [evalSets.tenantId, evalSets.id],
    }).onDelete('cascade'),
    index('eval_runs_tenant_set_created_idx').on(t.tenantId, t.evalSetId, t.createdAt.desc()),
    tenantIsolationPolicy(t.tenantId),
  ],
);

export const evalResults = pgTable(
  'eval_results',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    runId: uuid().notNull(),
    caseId: uuid().notNull(),
    /** The retrieved passages in rank order (chunk, document, rank, score). */
    retrieved: jsonb().$type<Record<string, unknown>[]>().notNull().default([]),
    answer: text(),
    /** answered, not_found, failed… as chat saves it. */
    answerStatus: text(),
    citations: jsonb().$type<Record<string, unknown>[]>().notNull().default([]),
    /** Per-metric scores for this case. */
    scores: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    /** The LLM judges' reasoning. */
    judge: jsonb().$type<Record<string, unknown>>(),
    latencyMs: integer(),
    costUsd: numeric({ precision: 12, scale: 6 }).notNull().default('0'),
    error: text(),
    createdAt: createdAt(),
  },
  (t) => [
    unique('eval_results_run_case_unique').on(t.runId, t.caseId),
    // Deleting a case (with its set) finds its results.
    index('eval_results_case_idx').on(t.caseId),
    foreignKey({
      name: 'eval_results_run_fk',
      columns: [t.tenantId, t.runId],
      foreignColumns: [evalRuns.tenantId, evalRuns.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'eval_results_case_fk',
      columns: [t.tenantId, t.caseId],
      foreignColumns: [evalCases.tenantId, evalCases.id],
    }).onDelete('cascade'),
    tenantIsolationPolicy(t.tenantId),
  ],
);

export type EvalSetRow = typeof evalSets.$inferSelect;
export type EvalCaseRow = typeof evalCases.$inferSelect;
