import type { Database, RetrievalCandidate, RetrievalFilters, RetrievalMode } from '@evidence/db';
import { hybridSearch } from '@evidence/db';
import type { Transaction } from '@evidence/db';
import type { EmbeddingCache } from '../embeddings/embed-query.js';
import { embedQuery } from '../embeddings/embed-query.js';
import type { Embedder } from '../embeddings/embedder.js';
import { passageInput } from '../embeddings/passage-input.js';
import type { Reranker } from '../rerank/reranker.js';
import { rerankForTenant } from '../rerank/reranker.js';
import type { TenantCallContext } from '../usage/metered.js';

// Retrieval as search and chat do it, shared with the eval runner so evals measure exactly
// what users get: embed the question (metered), hybrid search inside the caller's tenant
// transaction with their principals (permissions are a filter inside the query), then rerank.

/** Candidates retrieved for the reranker to choose from: one Cohere search unit (≤ 100). */
export const RERANK_CANDIDATES = 50;

export interface RetrievalDeps {
  db: Database;
  embedder: Embedder | null;
  reranker: Reranker | null;
  /** Question vectors per workspace; null or absent for none. */
  embeddingCache?: EmbeddingCache | null | undefined;
}

/** What the calls are metered as (chat and search by default; evals use their own). */
export interface RetrievalOperations {
  embed: string;
  rerank: string;
}

export const SEARCH_OPERATIONS: RetrievalOperations = {
  embed: 'search.embed',
  rerank: 'search.rerank',
};

export interface RetrieveInput {
  /** Whose view: loadUserPrincipals for a member. Empty finds nothing (and pays for nothing). */
  principals: readonly string[];
  query: string;
  limit: number;
  rerank: boolean;
  mode?: RetrievalMode | undefined;
  filters?: RetrievalFilters | undefined;
  operations?: RetrievalOperations | undefined;
}

export interface RetrievedPassage extends RetrievalCandidate {
  /** The reranker's relevance score and 1-based rank; null when not reranked. */
  rerankScore: number | null;
  rerankRank: number | null;
}

export interface RetrievalResult {
  results: RetrievedPassage[];
  reranked: boolean;
  /** Reranking was asked for but failed, so the results keep the hybrid order. */
  rerankFailed: boolean;
  embeddingCached: boolean;
}

/** No embedding provider is configured, so the vector list can't be searched. */
export class RetrievalNotConfiguredError extends Error {
  override readonly name = 'RetrievalNotConfiguredError';

  constructor() {
    super('No embedding provider is configured');
  }
}

/** What the reranker reads: the same context the embedding had (title, headings, passage). */
const rerankInput = (candidate: RetrievalCandidate): string =>
  passageInput({
    title: candidate.documentTitle,
    headingPath: candidate.headingPath,
    text: candidate.text,
  });

const unranked = (candidate: RetrievalCandidate): RetrievedPassage => ({
  ...candidate,
  rerankScore: null,
  rerankRank: null,
});

/**
 * The passages the principals may read that best match the query, in the given tenant
 * transaction. A reranker failure (rate limit, timeout, outage) keeps the hybrid order and says
 * so; `onRerankError` lets the caller log it. Cost-limit errors are thrown.
 */
export async function retrievePassages(
  deps: RetrievalDeps,
  context: TenantCallContext & { userId: string },
  tx: Transaction,
  input: RetrieveInput,
  onRerankError?: (error: unknown) => void,
): Promise<RetrievalResult> {
  const mode = input.mode ?? 'hybrid';
  const operations = input.operations ?? SEARCH_OPERATIONS;
  if (mode !== 'keyword' && !deps.embedder) throw new RetrievalNotConfiguredError();
  const none = { results: [], reranked: false, rerankFailed: false, embeddingCached: false };
  // Nothing is readable, so there is nothing to pay for.
  if (input.principals.length === 0) return none;

  let embedding: number[] | undefined;
  let embeddingCached = false;
  if (mode !== 'keyword' && deps.embedder) {
    // Metered on its own short transactions (cost-limit check, usage record).
    ({ embedding, cached: embeddingCached } = await embedQuery(
      deps.db,
      deps.embedder,
      context,
      input.query,
      deps.embeddingCache,
      operations.embed,
    ));
  }

  const reranker = input.rerank ? deps.reranker : null;
  const candidates = await hybridSearch(tx, {
    principals: input.principals,
    text: input.query,
    embedding,
    mode,
    limit: reranker ? Math.max(input.limit, RERANK_CANDIDATES) : input.limit,
    filters: input.filters,
  });
  const hybridOrder = (rerankFailed: boolean): RetrievalResult => ({
    results: candidates.slice(0, input.limit).map(unranked),
    reranked: false,
    rerankFailed,
    embeddingCached,
  });
  if (!reranker || candidates.length === 0) return hybridOrder(false);

  try {
    const ranking = await rerankForTenant(
      deps.db,
      reranker,
      context,
      input.query,
      candidates.map(rerankInput),
      input.limit,
      operations.rerank,
    );
    const results = ranking.flatMap((item, position) => {
      const candidate = candidates[item.index];
      return candidate ? [{ ...candidate, rerankScore: item.score, rerankRank: position + 1 }] : [];
    });
    return { results, reranked: true, rerankFailed: false, embeddingCached };
  } catch (error) {
    onRerankError?.(error);
    return hybridOrder(true);
  }
}
