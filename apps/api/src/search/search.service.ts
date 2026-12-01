import type { Embedder } from '@evidence/ai';
import { CostLimitExceededError, embedQuery } from '@evidence/ai';
import type { Database } from '@evidence/db';
import { hybridSearch, loadUserPrincipals } from '@evidence/db';
import type { SearchCandidate } from '@evidence/shared';
import { Inject, Injectable } from '@nestjs/common';
import { DATABASE } from '../database/database.module.js';
import type { Actor } from '../documents/actor.js';
import { TenantDb } from '../tenancy/tenant-db.js';
import { CostLimitError, SearchNotConfiguredError } from './search.errors.js';

/** Injection token for the query embedder; null when no provider is configured. */
export const EMBEDDER = Symbol('EMBEDDER');

/**
 * Retrieval for a signed-in member: the passages they may read that best match a question.
 * Permissions are applied inside the query (searchableChunks), never to its results.
 */
@Injectable()
export class SearchService {
  constructor(
    private readonly tenantDb: TenantDb,
    @Inject(DATABASE) private readonly db: Database,
    @Inject(EMBEDDER) private readonly embedder: Embedder | null,
  ) {}

  async retrieve(actor: Actor, query: string, limit: number): Promise<SearchCandidate[]> {
    if (!this.embedder) throw new SearchNotConfiguredError();
    const principals = await loadUserPrincipals(this.tenantDb.tx, actor.userId);
    // Nothing is readable, so there is nothing to pay for.
    if (principals.length === 0) return [];

    let embedding: number[];
    try {
      // Metered on its own short transactions (cost-limit check, usage record).
      embedding = await embedQuery(this.db, this.embedder, actor, query);
    } catch (error) {
      if (error instanceof CostLimitExceededError) throw new CostLimitError(error.message);
      throw error;
    }
    return hybridSearch(this.tenantDb.tx, { principals, text: query, embedding, limit });
  }
}
