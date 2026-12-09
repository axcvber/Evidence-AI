import type { EvalEvidence, EvalHistoryMessage } from '@evidence/shared';
import { evalCandidateStatuses, evalCaseTypes } from '@evidence/shared';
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
import { answerStatus, feedbackReason } from './chat.js';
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
    /** Injection cases: text the answer must not contain. */
    forbidden: text()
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
    // Compared as text: a new enum value can't be used in the migration that adds it.
    check(
      'eval_cases_forbidden',
      sql`(${t.type}::text = 'injection') = (cardinality(${t.forbidden}) > 0)`,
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

export const evalCandidateStatus = pgEnum('eval_candidate_status', evalCandidateStatuses);

/** A turn of a shared conversation, with the passages an answer drew on. */
export interface EvalCandidateTurn {
  role: 'user' | 'assistant';
  content: string;
  sourceChunkIds: string[];
}

/**
 * A downvoted answer its author chose to share with the workspace's admins (PHASES 4.9): a
 * copy, since conversations stay private to their author (no foreign key to the message, and
 * it stays if they delete the conversation). The answer and its passages were produced with
 * the author's access, so readers see them only as far as their own sharing allows.
 */
export const evalCandidates = pgTable(
  'eval_candidates',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    /** The shared answer (one share per answer). */
    messageId: uuid().notNull(),
    sharedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    question: text().notNull(),
    /** The turns before the question. */
    history: jsonb().$type<EvalCandidateTurn[]>().notNull().default([]),
    answer: text().notNull(),
    answerStatus: answerStatus().notNull(),
    sourceChunkIds: uuid()
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    /** The author's groups when they shared it: who the case should ask as. */
    askAsGroupIds: uuid()
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    feedbackReason: feedbackReason(),
    comment: text(),
    status: evalCandidateStatus().notNull().default('open'),
    /** The case made from it (no foreign key: deleting the case or its set keeps the record). */
    evalCaseId: uuid(),
    reviewedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    reviewedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('eval_candidates_message_unique').on(t.messageId),
    check(
      'eval_candidates_added_case',
      sql`(${t.status} = 'added') = (${t.evalCaseId} is not null)`,
    ),
    index('eval_candidates_status_idx').on(t.tenantId, t.status, t.createdAt),
    tenantIsolationPolicy(t.tenantId),
  ],
);

export type EvalCandidateRow = typeof evalCandidates.$inferSelect;
