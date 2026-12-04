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
