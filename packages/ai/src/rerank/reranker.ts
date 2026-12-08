import type { Database } from '@evidence/db';
import { meteredCall } from '../usage/metered.js';
import type { TenantCallContext } from '../usage/metered.js';

/** One document's place after reranking: its index in the input and its relevance score. */
export interface RerankedItem {
  index: number;
  /** Higher is more relevant; the scale depends on the model (Cohere: 0–1). */
  score: number;
}

export interface RerankResult {
  /** Most relevant first; at most `topN` items. */
  ranking: RerankedItem[];
  /** What the provider billed (Cohere: one query with up to 100 documents is one unit). */
  searchUnits: number;
}

/**
 * A model that reorders documents by relevance to a query, reading both together (a
 * cross-encoder). Cohere now; a self-hosted model (Hugging Face TEI) can replace it.
 */
export interface Reranker {
  readonly provider: string;
  readonly model: string;
  /** USD per search unit, recorded in usage_events. */
  readonly usdPerSearchUnit: number;
  rerank(query: string, documents: string[], topN: number): Promise<RerankResult>;
}

/**
 * Reranks for a workspace as one metered call (`search.rerank`): refused at the monthly cost
 * limit, recorded in usage_events with the search units billed.
 */
export async function rerankForTenant(
  db: Database,
  reranker: Reranker,
  context: TenantCallContext & { userId: string },
  query: string,
  documents: string[],
  topN: number,
  operation = 'search.rerank',
): Promise<RerankedItem[]> {
  const estimatedUnits = Math.max(1, Math.ceil(documents.length / 100));
  return meteredCall(
    db,
    {
      ...context,
      operation,
      provider: reranker.provider,
      model: reranker.model,
      estimatedCostUsd: estimatedUnits * reranker.usdPerSearchUnit,
      metadata: { documents: documents.length },
    },
    async () => {
      const result = await reranker.rerank(query, documents, topN);
      return {
        value: result.ranking,
        inputTokens: 0,
        costUsd: result.searchUnits * reranker.usdPerSearchUnit,
        metadata: { searchUnits: result.searchUnits },
      };
    },
  );
}
