import type { RetrievalFilters, RetrievalMode, Transaction } from '@evidence/db';
import { withTenantContext } from '@evidence/db';
import type { ChatModelId, ChatStage } from '@evidence/shared';
import { fastModelFor, NOT_FOUND_ANSWER } from '@evidence/shared';
import type { CitationVerification, VerifiableSource } from '../citations/verify.js';
import { verifyCitations } from '../citations/verify.js';
import { generateTextForTenant } from '../models/generate.js';
import type { ModelRegistry } from '../models/registry.js';
import { streamTextForTenant } from '../models/stream.js';
import type { AnswerSource, HistoryMessage } from '../prompts/answer.js';
import {
  buildAnswerPrompt,
  buildRewritePrompt,
  isNotFoundAnswer,
  parseRewrite,
} from '../prompts/answer.js';
import { noteSuspectedInjections, suspectedInjections } from '../prompts/injection-signals.js';
import type { TenantCallContext } from '../usage/metered.js';
import { CostLimitExceededError } from '../usage/metered.js';
import type {
  RetrievalDeps,
  RetrievalOperations,
  RetrievalResult,
  RetrievedPassage,
} from './retrieve.js';
import { retrievePassages, SEARCH_OPERATIONS } from './retrieve.js';

// Answering a question, as the chat does it, shared with the eval runner: rewrite a follow-up
// into a standalone query, retrieve, say "not found" without a model call when the evidence is
// weak, answer from numbered sources, and check the answer's citations. The chat streams what
// happens through the hooks; evals only read the outcome.

/** Passages given to the model as numbered sources. */
export const ANSWER_SOURCES = 8;
const ANSWER_MAX_OUTPUT_TOKENS = 1500;
const REWRITE_MAX_OUTPUT_TOKENS = 200;

export interface AnswerDeps extends RetrievalDeps {
  registry: ModelRegistry;
}

export interface AnswerOperations extends RetrievalOperations {
  rewrite: string;
  answer: string;
  verify: string;
}

export const CHAT_OPERATIONS: AnswerOperations = {
  ...SEARCH_OPERATIONS,
  rewrite: 'chat.rewrite',
  answer: 'chat.answer',
  verify: 'chat.verify',
};

export interface AnswerInput {
  question: string;
  history: HistoryMessage[];
  model: ChatModelId;
  /** The asker's principals, read in each retrieval transaction (so always current). */
  principalsFor: (tx: Transaction) => Promise<readonly string[]>;
  /** Below this reranker score for the best passage, answer "not found" without a model call. */
  minRelevance: number;
  /** Passages to retrieve (at least ANSWER_SOURCES; evals take more to score retrieval). */
  retrieveLimit?: number | undefined;
  rerank?: boolean | undefined;
  mode?: RetrievalMode | undefined;
  filters?: RetrievalFilters | undefined;
  /** Check the answer's citations (default true). */
  verify?: boolean | undefined;
  maxRetries?: number | undefined;
  abortSignal?: AbortSignal | undefined;
  operations?: AnswerOperations | undefined;
}

export interface AnswerHooks {
  onStage?: (stage: ChatStage) => void;
  /** The query retrieval will use (the question, or the rewritten follow-up). */
  onQuery?: (query: string) => void;
  /** The numbered sources the model answers from, before it starts. */
  onSources?: (sources: RetrievedPassage[]) => void;
  onTextStart?: () => void;
  onText?: (delta: string) => void;
  onTextEnd?: () => void;
  /** A step that fails soft (rewrite, rerank) failed; the answer goes on without it. */
  onSoftFailure?: (step: 'rewrite' | 'rerank', error: unknown) => void;
}

export interface AnswerOutcome {
  status: 'answered' | 'not_found' | 'stopped';
  text: string;
  query: string;
  /** Everything retrieved (up to `retrieveLimit`), in rank order. */
  retrieval: RetrievalResult;
  /** The passages the model answered from, numbered from 1 (empty when not found early). */
  sources: RetrievedPassage[];
  model: ChatModelId | null;
  fellBack: boolean;
  inputTokens: number;
  outputTokens: number;
  /** Null when the answer wasn't checked (not answered, or `verify: false`). */
  verification: CitationVerification | null;
}

export function answerSource(result: RetrievedPassage, n: number): AnswerSource {
  return {
    n,
    title: result.documentTitle,
    headingPath: result.headingPath,
    pageStart: result.pageStart,
    pageEnd: result.pageEnd,
    text: result.text,
  };
}

/**
 * Answers one question. Errors from the model (outage, cost limit, an interrupted stream) are
 * thrown; what had happened so far reached the caller through the hooks.
 */
export async function answerQuestion(
  deps: AnswerDeps,
  context: TenantCallContext & { userId: string },
  input: AnswerInput,
  hooks: AnswerHooks = {},
): Promise<AnswerOutcome> {
  const operations = input.operations ?? CHAT_OPERATIONS;
  const followUp = input.history.length > 0;
  if (followUp) hooks.onStage?.('rewriting');
  const query = followUp ? await rewrite(deps, context, input, operations, hooks) : input.question;
  hooks.onQuery?.(query);

  hooks.onStage?.('searching');
  const retrieval = await withTenantContext(deps.db, context, async (tx) =>
    retrievePassages(
      deps,
      context,
      tx,
      {
        principals: await input.principalsFor(tx),
        query,
        limit: Math.max(input.retrieveLimit ?? ANSWER_SOURCES, ANSWER_SOURCES),
        rerank: input.rerank ?? true,
        mode: input.mode,
        filters: input.filters,
        operations,
      },
      (error) => hooks.onSoftFailure?.('rerank', error),
    ),
  );
  const sources = retrieval.results.slice(0, ANSWER_SOURCES);
  const outcome = {
    query,
    retrieval,
    model: null,
    fellBack: false,
    inputTokens: 0,
    outputTokens: 0,
    verification: null,
  };
  const best = sources[0]?.rerankScore ?? 0;
  // Weak evidence: say so without paying a model to say it.
  if (sources.length === 0 || (retrieval.reranked && best < input.minRelevance)) {
    hooks.onTextStart?.();
    hooks.onText?.(NOT_FOUND_ANSWER);
    hooks.onTextEnd?.();
    return { ...outcome, status: 'not_found', text: NOT_FOUND_ANSWER, sources: [] };
  }

  hooks.onSources?.(sources);
  // A note for the trace only: the prompt's tags and rules are the defence.
  noteSuspectedInjections(suspectedInjections(sources));
  hooks.onStage?.('answering');
  hooks.onTextStart?.();
  const answer = await streamTextForTenant(deps.db, deps.registry, context, {
    model: input.model,
    ...buildAnswerPrompt({
      question: input.question,
      sources: sources.map((result, index) => answerSource(result, index + 1)),
      history: input.history,
    }),
    maxOutputTokens: ANSWER_MAX_OUTPUT_TOKENS,
    maxRetries: input.maxRetries,
    operation: operations.answer,
    abortSignal: input.abortSignal,
    onText: (delta) => hooks.onText?.(delta),
  });
  hooks.onTextEnd?.();
  const answered = {
    ...outcome,
    text: answer.text,
    sources,
    model: answer.model,
    fellBack: answer.fellBack,
    inputTokens: answer.inputTokens,
    outputTokens: answer.outputTokens,
  };
  if (answer.aborted) return { ...answered, status: 'stopped' };
  if (isNotFoundAnswer(answer.text)) return { ...answered, status: 'not_found' };
  if (input.verify === false) return { ...answered, status: 'answered' };

  // The judge is the fast model of the provider that answered: if the workspace's provider
  // was down, its fast model likely is too. A failed check leaves the answer, unverified.
  hooks.onStage?.('verifying');
  const verifiable: VerifiableSource[] = sources.map((result, index) => ({
    ...answerSource(result, index + 1),
    chunkId: result.chunkId,
  }));
  const verification = await verifyCitations(deps.db, deps.registry, context, {
    question: input.question,
    answer: answer.text,
    sources: verifiable,
    model: answer.model,
    maxRetries: input.maxRetries,
    operation: operations.verify,
  });
  return { ...answered, status: 'answered', verification };
}

/** A follow-up as a standalone search query; the question as typed if rewriting fails. */
async function rewrite(
  deps: AnswerDeps,
  context: TenantCallContext,
  input: AnswerInput,
  operations: AnswerOperations,
  hooks: AnswerHooks,
): Promise<string> {
  try {
    const { text } = await generateTextForTenant(deps.db, deps.registry, context, {
      model: fastModelFor(input.model),
      ...buildRewritePrompt({ question: input.question, history: input.history }),
      maxOutputTokens: REWRITE_MAX_OUTPUT_TOKENS,
      maxRetries: input.maxRetries,
      operation: operations.rewrite,
    });
    return parseRewrite(text) ?? input.question;
  } catch (error) {
    if (error instanceof CostLimitExceededError) throw error;
    hooks.onSoftFailure?.('rewrite', error);
    return input.question;
  }
}
