import { createHash } from 'node:crypto';
import type { Database } from '@evidence/db';
import { embedForTenant } from './embed-for-tenant.js';
import type { Embedder } from './embedder.js';
import type { TenantCallContext } from '../usage/metered.js';

/**
 * Rough token count for the cost-limit estimate (the API has no tokenizer); English averages
 * about four characters per token, so three errs on the high side. The tokens the provider
 * reports are what gets recorded.
 */
const estimateTokens = (text: string) => Math.max(1, Math.ceil(text.length / 3));

/**
 * Vectors of questions already embedded. Implementations may fail (e.g. Redis is down): a
 * failed read is a miss and a failed write is ignored, since the cache only saves money.
 */
export interface EmbeddingCache {
  get(key: string): Promise<number[] | null>;
  set(key: string, vector: number[]): Promise<void>;
}

/** Spacing differences don't change the question. Case is kept: it can change the vector. */
export function normalizeQuery(text: string): string {
  return text.normalize('NFC').trim().replace(/\s+/g, ' ');
}

/**
 * The cache key of a question: per workspace, so no workspace can learn (from a faster
 * answer) that another one asked the same thing, and per model, so vectors never mix.
 */
export function queryCacheKey(tenantId: string, embedder: Embedder, text: string): string {
  return createHash('sha256')
    .update(`${tenantId}\0${embedder.provider}:${embedder.model}\0${normalizeQuery(text)}`)
    .digest('hex');
}

export interface QueryEmbedding {
  embedding: number[];
  /** Served from the cache: no provider call, nothing paid or recorded. */
  cached: boolean;
}

/**
 * Embeds a search question for a workspace: from the cache when the workspace asked it
 * before, otherwise one metered call (`search.embed`, refused at the monthly cost limit and
 * recorded in usage_events) whose vector is then cached.
 */
export async function embedQuery(
  db: Database,
  embedder: Embedder,
  context: TenantCallContext & { userId: string },
  text: string,
  cache?: EmbeddingCache | null,
  operation = 'search.embed',
): Promise<QueryEmbedding> {
  const key = cache ? queryCacheKey(context.tenantId, embedder, text) : null;
  if (cache && key) {
    const hit = await cache.get(key).catch(() => null);
    if (hit?.length === embedder.dimensions) return { embedding: hit, cached: true };
  }
  const [vector] = await embedForTenant(db, embedder, { ...context, operation }, [
    { text, tokens: estimateTokens(text) },
  ]);
  if (!vector) throw new Error('The embedding provider returned no vector');
  if (cache && key) await cache.set(key, vector).catch(() => undefined);
  return { embedding: vector, cached: false };
}
