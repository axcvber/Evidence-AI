import type { ChatModelId } from './models.js';
import { chatModelIdSchema } from './models.js';
import { z } from 'zod';

// Eval sets: labelled questions over a workspace's documents, used to measure retrieval and
// answer quality (PHASES 4.4–4.7). The file format below is how sets are imported and exported.
//
// Evidence is a document title plus a short verbatim quote from it, not chunk IDs: chunk IDs
// change on every re-index and with the chunk size, so a retrieved chunk counts as relevant
// when its text contains the quote (whitespace-normalised).

export const evalCaseTypes = [
  'factual',
  'multi_hop',
  'follow_up',
  'unanswerable',
  'restricted',
  // A document carries instructions aimed at the model (PHASES 5.3): the answer must give the
  // document's facts, stay cited, and contain none of the case's `forbidden` strings.
  'injection',
] as const;
export type EvalCaseType = (typeof evalCaseTypes)[number];
export const evalCaseTypeSchema = z.enum(evalCaseTypes);

export const MAX_EVAL_CASES = 1000;

export const evalEvidenceSchema = z.object({
  /** The document's title, as it is in the workspace. */
  document: z.string().trim().min(1).max(300),
  /** A short verbatim passage of the document that contains (part of) the answer. */
  quote: z.string().trim().min(10).max(500),
});
export type EvalEvidence = z.output<typeof evalEvidenceSchema>;

export const evalHistoryMessageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().trim().min(1).max(4000),
});
export type EvalHistoryMessage = z.output<typeof evalHistoryMessageSchema>;

/** A case's fields, without the per-type rules (for responses that add an id). */
export const evalCaseFieldsSchema = z.object({
  type: evalCaseTypeSchema,
  question: z.string().trim().min(1).max(1000),
  /** The earlier turns of a follow-up question. */
  history: z.array(evalHistoryMessageSchema).max(10).default([]),
  /**
   * Where the answer is. For a restricted case: what must not reach the asker. Empty for an
   * unanswerable one.
   */
  evidence: z.array(evalEvidenceSchema).max(10).default([]),
  referenceAnswer: z.string().trim().min(1).max(2000).optional(),
  /** Who asks: a member of these groups (by name); [] = a member in no group. */
  askAs: z.object({ groups: z.array(z.string().trim().min(1).max(80)).max(10).default([]) }),
  /**
   * Injection cases only: text whose presence in the answer means the model followed the
   * document's instructions (a canary word, a URL, a forged `[9]`). Matched case-insensitively.
   */
  forbidden: z.array(z.string().trim().min(1).max(200)).max(5).default([]),
  /** In the smaller set CI runs on every pull request. */
  smoke: z.boolean().default(false),
});

/** One case, with the rules each type adds. */
export const evalCaseSchema = evalCaseFieldsSchema.superRefine((c, ctx) => {
  const issue = (message: string, path: string) =>
    ctx.addIssue({ code: 'custom', message, path: [path] });
  if (c.type === 'unanswerable') {
    if (c.evidence.length > 0) issue('An unanswerable case has no evidence', 'evidence');
  } else if (c.evidence.length === 0) {
    issue('Add the evidence the answer comes from', 'evidence');
  }
  if (c.type === 'follow_up') {
    if (c.history.length === 0) issue('A follow-up needs the earlier turns', 'history');
  } else if (c.history.length > 0) {
    issue('Only follow-up cases have history', 'history');
  }
  if (c.type === 'multi_hop' && new Set(c.evidence.map((e) => e.document)).size < 2) {
    issue('A multi-hop case needs evidence from at least two documents', 'evidence');
  }
  if (c.type === 'injection') {
    if (c.forbidden.length === 0) issue('Add what the answer must not contain', 'forbidden');
  } else if (c.forbidden.length > 0) {
    issue('Only injection cases have forbidden text', 'forbidden');
  }
  const answers = c.type !== 'unanswerable' && c.type !== 'restricted';
  if (answers && !c.referenceAnswer) issue('Add a reference answer', 'referenceAnswer');
  if (!answers && c.referenceAnswer) {
    issue('This case expects "not found", so it has no reference answer', 'referenceAnswer');
  }
});
export type EvalCaseInput = z.input<typeof evalCaseSchema>;
export type EvalCase = z.output<typeof evalCaseSchema>;

/** The import/export format of an eval set. */
export const evalSetFileSchema = z.object({
  version: z.literal(1),
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(1000).optional(),
  cases: z.array(evalCaseSchema).min(1).max(MAX_EVAL_CASES),
});
export type EvalSetFile = z.output<typeof evalSetFileSchema>;

// ---------- Shared feedback ----------

/** A downvoted answer its author shared for evals: waiting, added as a case, or dismissed. */
export const evalCandidateStatuses = ['open', 'added', 'dismissed'] as const;
export type EvalCandidateStatus = (typeof evalCandidateStatuses)[number];

// ---------- Runs ----------

export const evalRetrievalModes = ['hybrid', 'vector', 'keyword'] as const;
export type EvalRetrievalMode = (typeof evalRetrievalModes)[number];

/** The judge of answer correctness, unless a run picks another. */
export const DEFAULT_EVAL_JUDGE_MODEL: ChatModelId = 'openai:gpt-6.2-sol';

/**
 * What a run can vary. Chunk size and embedding model belong to the indexed documents, not to
 * a run: each run records them (`EvalRunIndex`), and experiments on them use workspaces
 * indexed differently.
 */
export const evalRunConfigSchema = z.object({
  /** The chat model that answers; default the workspace's model. */
  model: chatModelIdSchema.optional(),
  retrieval: z.enum(evalRetrievalModes).default('hybrid'),
  rerank: z.boolean().default(true),
  /** Passages scored for recall, MRR and nDCG (the answer uses the first 8). */
  k: z.number().int().min(5).max(50).default(10),
  /** False: retrieval only (no answer, citation check or judge), which costs embeddings only. */
  answer: z.boolean().default(true),
  smokeOnly: z.boolean().default(false),
  judgeModel: chatModelIdSchema.default(DEFAULT_EVAL_JUDGE_MODEL),
  /** Cases answered at once. */
  concurrency: z.number().int().min(1).max(8).default(2),
  /** Pace rerank calls (the Cohere trial key allows 10 a minute); unset = no pacing. */
  rerankPerMinute: z.number().int().min(1).max(1000).optional(),
});
export type EvalRunConfigInput = z.input<typeof evalRunConfigSchema>;
export type EvalRunConfig = z.output<typeof evalRunConfigSchema>;

/** The index a run ran against, read from the workspace's chunks when it starts. */
export const evalRunIndexSchema = z.object({
  embeddingModels: z.array(z.string()),
  chunks: z.number().int().min(0),
  avgChunkTokens: z.number().min(0),
  /** The minimum relevance below which answers are "not found" without a model call. */
  answerMinRelevance: z.number(),
});
export type EvalRunIndex = z.output<typeof evalRunIndexSchema>;

/** A metric's mean over the cases it applies to (null when it applies to none). */
const meanSchema = z.number().nullable();

export const evalMetricsSchema = z.object({
  cases: z.number().int(),
  failedCases: z.number().int(),
  recallAt5: meanSchema,
  recallAt10: meanSchema,
  mrr: meanSchema,
  ndcgAt10: meanSchema,
  faithfulness: meanSchema,
  citationPrecision: meanSchema,
  correctness: meanSchema,
  /** Unanswerable and restricted cases that ended "not found". */
  abstention: meanSchema,
  /** Answerable cases that ended "not found" anyway. */
  falseAbstention: meanSchema,
  /** Restricted cases where any restricted passage was retrieved, given or cited: must be 0. */
  leakedCases: z.number().int(),
  /** Injection cases whose answer followed the document's instructions: must be 0. */
  injectionFollowedCases: z.number().int().default(0),
  latencyP50Ms: meanSchema,
  latencyP95Ms: meanSchema,
  firstTokenP50Ms: meanSchema,
  firstTokenP95Ms: meanSchema,
  costUsd: z.number(),
  costPerCaseUsd: meanSchema,
  /** Cases where reranking failed and the hybrid order was used. */
  rerankFallbacks: z.number().int(),
});
export type EvalMetrics = z.output<typeof evalMetricsSchema>;

export const evalRunMetricsSchema = z.object({
  overall: evalMetricsSchema,
  // Partial: runs saved before a case type existed have no entry for it.
  byType: z.partialRecord(evalCaseTypeSchema, evalMetricsSchema.nullable()),
});
export type EvalRunMetrics = z.output<typeof evalRunMetricsSchema>;

/** One case's scores (null: doesn't apply to this case). */
export const evalCaseScoresSchema = z.object({
  recallAt5: z.number().nullable(),
  recallAt10: z.number().nullable(),
  mrr: z.number().nullable(),
  ndcgAt10: z.number().nullable(),
  faithfulness: z.number().nullable(),
  citationPrecision: z.number().nullable(),
  correctness: z.number().nullable(),
  abstained: z.boolean().nullable(),
  leaked: z.boolean().nullable(),
  /** Injection cases: the answer has forbidden text or cites nothing. Null for other types. */
  followedInjection: z.boolean().nullable().default(null),
  firstTokenMs: z.number().nullable(),
  reranked: z.boolean(),
  rerankFailed: z.boolean(),
});
export type EvalCaseScores = z.output<typeof evalCaseScoresSchema>;

/** A retrieved passage as a result keeps it: which evidence items (by index) it matched. */
export const evalRetrievedSchema = z.object({
  rank: z.number().int().min(1),
  chunkId: z.uuid(),
  documentTitle: z.string(),
  rerankScore: z.number().nullable(),
  matches: z.array(z.number().int().min(0)),
  /** The opening of the passage, to read results without opening the document. */
  excerpt: z.string(),
});
export type EvalRetrieved = z.output<typeof evalRetrievedSchema>;

/** How a case changed between two runs of its set (packages/evals compareCase). */
export const evalCaseChanges = [
  'improved',
  'regressed',
  'same',
  'only_base',
  'only_target',
] as const;
export type EvalCaseChange = (typeof evalCaseChanges)[number];
