import type { EmbeddingCache, Embedder, Reranker, UsageLimits } from '@evidence/ai';
import type { RetrievalDeps, RetrievedPassage } from '@evidence/ai';
import { CostLimitExceededError, retrievePassages, withTrace } from '@evidence/ai';
import type { Database, Transaction } from '@evidence/db';
import { loadUserPrincipals } from '@evidence/db';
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

function toResult(passage: RetrievedPassage): SearchCandidate {
  return { ...passage, updatedAt: passage.updatedAt.toISOString() };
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

  /** What retrieval needs, for chat's answer pipeline. */
  get retrievalDeps(): RetrievalDeps {
    return {
      db: this.db,
      embedder: this.embedder,
      reranker: this.reranker,
      embeddingCache: this.embeddingCache,
    };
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
    try {
      const retrieval = await retrievePassages(
        {
          db: this.db,
          embedder: this.embedder,
          reranker: this.reranker,
          embeddingCache: this.embeddingCache,
        },
        { ...actor, limits: this.limits },
        tx,
        {
          principals: await loadUserPrincipals(tx, actor.userId),
          query: input.query,
          limit: input.limit,
          rerank: input.rerank,
          filters: {
            collectionIds: input.collectionIds,
            fileTypes: input.fileTypes,
            updatedAfter: input.updatedAfter ? new Date(input.updatedAfter) : undefined,
          },
        },
        // Rate limits (the trial key allows 10 a minute), timeouts and outages fall back to
        // the hybrid order: search keeps working without the reranker.
        (error) => {
          this.logger.warn(
            `Reranking failed, keeping the hybrid order: ${error instanceof Error ? error.name : 'unknown error'}`,
          );
        },
      );
      return {
        results: retrieval.results.map(toResult),
        reranked: retrieval.reranked,
        embeddingCached: retrieval.embeddingCached,
      };
    } catch (error) {
      if (error instanceof CostLimitExceededError) throw new CostLimitError(error);
      throw error;
    }
  }
}
