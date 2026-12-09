import { z } from 'zod';
import {
  evalCandidateStatuses,
  evalCaseChanges,
  evalCaseFieldsSchema,
  evalCaseSchema,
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

/**
 * A retrieved passage as the viewer may see it. Results were retrieved as the case's askAs
 * groups, not as the viewer: a passage of a document the viewer can't read shows only its rank
 * and which evidence it matched, never its title or text (no role bypasses sharing).
 */
export const evalResultPassageSchema = z.discriminatedUnion('available', [
  evalRetrievedSchema.extend({ available: z.literal(true) }),
  z.object({
    available: z.literal(false),
    rank: z.number().int().min(1),
    matches: z.array(z.number().int().min(0)),
  }),
]);
export type EvalResultPassage = z.output<typeof evalResultPassageSchema>;

export const evalResultSchema = z.object({
  caseId: z.uuid(),
  position: z.number().int().min(0),
  type: evalCaseTypeSchema,
  question: z.string(),
  /** The case as written, for expected vs retrieved. */
  history: z.array(evalHistoryMessageSchema),
  evidence: z.array(evalEvidenceSchema),
  referenceAnswer: z.string().nullable(),
  /** Null when not answered, or hidden (`answerHidden`). */
  answer: z.string().nullable(),
  /**
   * The answer and the judge's reason are hidden when any retrieved passage is one the viewer
   * can't read: they may repeat its text.
   */
  answerHidden: z.boolean(),
  answerStatus: z.string().nullable(),
  scores: evalCaseScoresSchema,
  retrieved: z.array(evalResultPassageSchema),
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

// ---------- Shared feedback ----------

/** A passage a shared answer drew on, as the viewer may see it (title only when readable). */
export const evalCandidateSourceSchema = z.discriminatedUnion('available', [
  z.object({ available: z.literal(true), documentId: z.uuid(), documentTitle: z.string() }),
  z.object({ available: z.literal(false) }),
]);

/**
 * A downvoted answer its author shared for evals. The answer and earlier answers were written
 * from the author's documents: each is shown only when the viewer can read every passage it
 * drew on. Questions and the author's own feedback are always shown.
 */
export const evalCandidateSchema = z.object({
  id: z.uuid(),
  status: z.enum(evalCandidateStatuses),
  /** The author's name; null when they are no longer a member. */
  sharedBy: z.string().nullable(),
  question: z.string(),
  history: z.array(
    z.object({
      role: z.enum(['user', 'assistant']),
      /** Null when hidden. */
      content: z.string().nullable(),
      hidden: z.boolean(),
    }),
  ),
  answer: z.string().nullable(),
  answerHidden: z.boolean(),
  answerStatus: z.string(),
  sources: z.array(evalCandidateSourceSchema),
  /** The author's groups when they shared it (deleted groups are left out). */
  askAs: z.object({ groups: z.array(z.string()) }),
  feedbackReason: z.string().nullable(),
  comment: z.string().nullable(),
  evalCaseId: z.uuid().nullable(),
  createdAt: z.iso.datetime(),
  reviewedAt: z.iso.datetime().nullable(),
});
export type EvalCandidate = z.output<typeof evalCandidateSchema>;

const evalCandidateParams = z.object({ evalCandidateId: z.uuid() });

export const addEvalCaseBodySchema = z.object({
  case: evalCaseSchema,
  /** The shared answer this case comes from; it is marked added. */
  candidateId: z.uuid().optional(),
});
export type AddEvalCaseBody = z.input<typeof addEvalCaseBodySchema>;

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
  addCase: defineEndpoint({
    method: 'POST',
    path: '/eval-sets/:evalSetId/cases',
    summary: 'Add one case at the end of a set; its evidence must be in documents you can read',
    params: evalSetParams,
    body: addEvalCaseBodySchema,
    response: evalCaseItemSchema,
    status: 201,
  }),
  listCandidates: defineEndpoint({
    method: 'GET',
    path: '/eval-candidates',
    summary: 'List downvoted answers members shared for evals, newest first',
    query: cursorQuerySchema.extend({ status: z.enum(evalCandidateStatuses).default('open') }),
    response: cursorPageSchema(evalCandidateSchema),
  }),
  dismissCandidate: defineEndpoint({
    method: 'POST',
    path: '/eval-candidates/:evalCandidateId/dismiss',
    summary: 'Dismiss a shared answer without adding it to a set',
    params: evalCandidateParams,
    response: evalCandidateSchema,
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
