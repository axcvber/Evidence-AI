import { z } from 'zod';
import {
  evalCaseChanges,
  evalCaseFieldsSchema,
  evalEvidenceSchema,
  evalHistoryMessageSchema,
  evalCaseScoresSchema,
  evalCaseTypeSchema,
  evalRetrievedSchema,
  evalRunConfigSchema,
  evalRunIndexSchema,
  evalRunMetricsSchema,
  evalSetFileSchema,
} from '../evals.js';
import { chatModelIdSchema } from '../models.js';
import { cursorPageSchema, cursorQuerySchema } from './common.js';
import { defineEndpoint } from './define.js';

export const evalSetSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  description: z.string().nullable(),
  caseCount: z.number().int().min(0),
  /** Cases per type (every type present, 0 when none). */
  typeCounts: z.record(evalCaseTypeSchema, z.number().int().min(0)),
  smokeCount: z.number().int().min(0),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type EvalSet = z.output<typeof evalSetSchema>;

export const evalCaseItemSchema = evalCaseFieldsSchema.extend({
  id: z.uuid(),
  position: z.number().int().min(0),
});
export type EvalCaseItem = z.output<typeof evalCaseItemSchema>;

const evalSetParams = z.object({ evalSetId: z.uuid() });
const evalRunParams = z.object({ evalRunId: z.uuid() });

export const evalRunStatuses = ['queued', 'running', 'completed', 'failed'] as const;

export const evalRunSchema = z.object({
  id: z.uuid(),
  evalSetId: z.uuid(),
  evalSetName: z.string(),
  status: z.enum(evalRunStatuses),
  /** The config as run: the model resolved to the workspace's when none was given. */
  config: evalRunConfigSchema.extend({ model: chatModelIdSchema }),
  /** The index it ran against; null until the run starts. */
  index: evalRunIndexSchema.nullable(),
  /** Null until the run completes (or fails part-way: then over the finished cases). */
  metrics: evalRunMetricsSchema.nullable(),
  caseCount: z.number().int().min(0),
  /** Cases with a result so far. */
  doneCount: z.number().int().min(0),
  costUsd: z.number(),
  error: z.string().nullable(),
  createdAt: z.iso.datetime(),
  startedAt: z.iso.datetime().nullable(),
  finishedAt: z.iso.datetime().nullable(),
});
export type EvalRun = z.output<typeof evalRunSchema>;

export const evalResultSchema = z.object({
  caseId: z.uuid(),
  position: z.number().int().min(0),
  type: evalCaseTypeSchema,
  question: z.string(),
  /** The case as written, for expected vs retrieved. */
  history: z.array(evalHistoryMessageSchema),
  evidence: z.array(evalEvidenceSchema),
  referenceAnswer: z.string().nullable(),
  answer: z.string().nullable(),
  answerStatus: z.string().nullable(),
  scores: evalCaseScoresSchema,
  retrieved: z.array(evalRetrievedSchema),
  citations: z.array(z.object({ n: z.number().int(), verdict: z.string() })),
  /** The correctness judge's score reason; null when not judged. */
  judgeReason: z.string().nullable(),
  latencyMs: z.number().int().nullable(),
  costUsd: z.number(),
  error: z.string().nullable(),
});
export type EvalResult = z.output<typeof evalResultSchema>;

const compareSide = z.object({
  /** The case's outcome score, 0–1 (null: nothing to score). */
  outcome: z.number().nullable(),
  scores: evalCaseScoresSchema,
  answerStatus: z.string().nullable(),
  failed: z.boolean(),
});

export const evalComparisonSchema = z.object({
  base: evalRunSchema,
  target: evalRunSchema,
  counts: z.record(z.enum(evalCaseChanges), z.number().int().min(0)),
  cases: z.array(
    z.object({
      caseId: z.uuid(),
      position: z.number().int().min(0),
      type: evalCaseTypeSchema,
      question: z.string(),
      change: z.enum(evalCaseChanges),
      base: compareSide.nullable(),
      target: compareSide.nullable(),
    }),
  ),
});
export type EvalComparison = z.output<typeof evalComparisonSchema>;

export const evalEndpoints = {
  listSets: defineEndpoint({
    method: 'GET',
    path: '/eval-sets',
    summary: 'List the eval sets of the workspace, by name',
    query: cursorQuerySchema,
    response: cursorPageSchema(evalSetSchema),
  }),
  importSet: defineEndpoint({
    method: 'POST',
    path: '/eval-sets/import',
    summary: 'Create an eval set from its JSON file',
    body: evalSetFileSchema,
    response: evalSetSchema,
    status: 201,
  }),
  exportSet: defineEndpoint({
    method: 'GET',
    path: '/eval-sets/:evalSetId/export',
    summary: 'An eval set as its JSON file (the import format)',
    params: evalSetParams,
    response: evalSetFileSchema,
  }),
  listCases: defineEndpoint({
    method: 'GET',
    path: '/eval-sets/:evalSetId/cases',
    summary: "List an eval set's cases, in order",
    params: evalSetParams,
    query: cursorQuerySchema.extend({ type: evalCaseTypeSchema.optional() }),
    response: cursorPageSchema(evalCaseItemSchema),
  }),
  startRun: defineEndpoint({
    method: 'POST',
    path: '/eval-sets/:evalSetId/runs',
    summary: 'Run an eval set (queued for the worker)',
    params: evalSetParams,
    body: evalRunConfigSchema,
    response: evalRunSchema,
    status: 202,
  }),
  listRuns: defineEndpoint({
    method: 'GET',
    path: '/eval-runs',
    summary: 'Eval runs, newest first',
    query: cursorQuerySchema.extend({ evalSetId: z.uuid().optional() }),
    response: cursorPageSchema(evalRunSchema),
  }),
  compareRuns: defineEndpoint({
    method: 'GET',
    path: '/eval-runs/compare',
    summary: 'Compare two runs of a set, case by case (improved, regressed, same)',
    query: z.object({ base: z.uuid(), target: z.uuid() }),
    response: evalComparisonSchema,
  }),
  deleteRun: defineEndpoint({
    method: 'DELETE',
    path: '/eval-runs/:evalRunId',
    summary: 'Delete a finished eval run and its results',
    params: evalRunParams,
    response: z.object({ deleted: z.literal(true) }),
  }),
  getRun: defineEndpoint({
    method: 'GET',
    path: '/eval-runs/:evalRunId',
    summary: 'An eval run: its config, status and metrics',
    params: evalRunParams,
    response: evalRunSchema,
  }),
  listResults: defineEndpoint({
    method: 'GET',
    path: '/eval-runs/:evalRunId/results',
    summary: "An eval run's results per case, in the set's order",
    params: evalRunParams,
    query: cursorQuerySchema.extend({ type: evalCaseTypeSchema.optional() }),
    response: cursorPageSchema(evalResultSchema),
  }),
  deleteSet: defineEndpoint({
    method: 'DELETE',
    path: '/eval-sets/:evalSetId',
    summary: 'Delete an eval set with its cases, runs and results',
    params: evalSetParams,
    response: z.object({ deleted: z.literal(true) }),
  }),
};
