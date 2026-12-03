import type { EmbeddingCache, Embedder, Reranker, UsageLimits } from '@evidence/ai';
import { CostLimitExceededError, embedQuery, rerankForTenant, withTrace } from '@evidence/ai';
import type { Database, RetrievalCandidate, Transaction } from '@evidence/db';
import { hybridSearch, loadUserPrincipals } from '@evidence/db';
import type {
  EndpointResponse,
  SearchCandidate,
  searchEndpoints,
  ValidatedInput,
} from '@evidence/shared';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { DATABASE } from '../database/database.module.js';
import type { Actor } from '../documents/actor.js';
import { TenantDb } from '../tenancy/tenant-db.js';
import { USAGE_LIMITS } from '../usage/usage-limits.module.js';
import { CostLimitError, SearchNotConfiguredError } from './search.errors.js';

export type SearchInput = ValidatedInput<typeof searchEndpoints.search>['body'];
export type SearchOutput = EndpointResponse<typeof searchEndpoints.search> & {
  /** For the trace only (the contract filters it out of responses). */
  embeddingCached?: boolean;
};

/** Injection token for the query embedder; null when no provider is configured. */
export const EMBEDDER = Symbol('EMBEDDER');
/** Injection token for the cache of question vectors (per workspace); null for none. */
export const EMBEDDING_CACHE = Symbol('EMBEDDING_CACHE');
/** Injection token for the reranker; null when none is configured. */
export const RERANKER = Symbol('RERANKER');

/** Candidates retrieved for the reranker to choose from: one Cohere search unit (≤ 100). */
export const RERANK_CANDIDATES = 50;

/** What the reranker reads: the same context the embedding had (heading path + passage). */
function rerankInput(candidate: RetrievalCandidate): string {
  return candidate.headingPath.length > 0
    ? `${candidate.headingPath.join(' > ')}\n\n${candidate.text}`
    : candidate.text;
}

function toResult(
  candidate: RetrievalCandidate,
  rerank: { score: number; rank: number } | null = null,
): SearchCandidate {
  return {
    ...candidate,
    updatedAt: candidate.updatedAt.toISOString(),
    rerankScore: rerank?.score ?? null,
    rerankRank: rerank?.rank ?? null,
  };
}

/**
 * Retrieval for a signed-in member: the passages they may read that best match a question.
 * Permissions are applied inside the query (searchableChunks), never to its results; the
 * reranker only reorders passages retrieval already allowed.
 */
@Injectable()
export class SearchService {
  private readonly logger = new Logger(SearchService.name);

  constructor(
    private readonly tenantDb: TenantDb,
    @Inject(DATABASE) private readonly db: Database,
    @Inject(EMBEDDER) private readonly embedder: Embedder | null,
    @Inject(RERANKER) private readonly reranker: Reranker | null,
    @Inject(EMBEDDING_CACHE) private readonly embeddingCache: EmbeddingCache | null,
    @Inject(USAGE_LIMITS) private readonly limits: UsageLimits,
  ) {}

  /** One search, as one Langfuse trace (its embedding and rerank calls are the children). */
  retrieve(actor: Actor, input: SearchInput): Promise<SearchOutput> {
    return withTrace(
      'search',
      { ...actor, input: { query: input.query, limit: input.limit, rerank: input.rerank } },
      () => this.retrieveIn(this.tenantDb.tx, actor, input),
      (output) => ({
        results: output.results.length,
        reranked: output.reranked,
        embeddingCached: output.embeddingCached ?? false,
      }),
    );
  }

  /** Whether questions can be embedded (an embedding provider is configured). */
  get configured(): boolean {
    return this.embedder !== null;
  }

  /**
   * The retrieval itself, in the given tenant transaction: the request's for POST /search, its
   * own for chat (an answer outlives the request's transaction).
   */
  async retrieveIn(
    tx: Transaction,
    actor: Actor,
    input: Pick<SearchInput, 'query' | 'limit' | 'rerank'> &
      Partial<Pick<SearchInput, 'collectionIds' | 'fileTypes' | 'updatedAfter'>>,
  ): Promise<SearchOutput> {
    if (!this.embedder) throw new SearchNotConfiguredError();
    const { query, limit } = input;
    const principals = await loadUserPrincipals(tx, actor.userId);
    // Nothing is readable, so there is nothing to pay for.
    if (principals.length === 0) return { results: [], reranked: false };

    let embedding: number[];
    let embeddingCached: boolean;
    try {
      // Metered on its own short transactions (cost-limit check, usage record).
      ({ embedding, cached: embeddingCached } = await embedQuery(
        this.db,
        this.embedder,
        { ...actor, limits: this.limits },
        query,
        this.embeddingCache,
      ));
    } catch (error) {
      if (error instanceof CostLimitExceededError) throw new CostLimitError(error);
      throw error;
    }

    const reranker = input.rerank ? this.reranker : null;
    const candidates = await hybridSearch(tx, {
      principals,
      text: query,
      embedding,
      limit: reranker ? Math.max(limit, RERANK_CANDIDATES) : limit,
      filters: {
        collectionIds: input.collectionIds,
        fileTypes: input.fileTypes,
        updatedAfter: input.updatedAfter ? new Date(input.updatedAfter) : undefined,
      },
    });
    const hybridOrder = () => ({
      results: candidates.slice(0, limit).map((candidate) => toResult(candidate)),
      reranked: false,
      embeddingCached,
    });
    if (!reranker || candidates.length === 0) return hybridOrder();

    try {
      const ranking = await rerankForTenant(
        this.db,
        reranker,
        { ...actor, limits: this.limits },
        query,
        candidates.map(rerankInput),
        limit,
      );
      const results = ranking.flatMap((item, position) => {
        const candidate = candidates[item.index];
        return candidate ? [toResult(candidate, { score: item.score, rank: position + 1 })] : [];
      });
      return { results, reranked: true, embeddingCached };
    } catch (error) {
      // Rate limits (the trial key allows 10 a minute), timeouts and outages fall back to
      // the hybrid order: search keeps working without the reranker.
      this.logger.warn(
        `Reranking failed, keeping the hybrid order: ${error instanceof Error ? error.name : 'unknown error'}`,
      );
      return hybridOrder();
    }
  }
}
