import type { EmbeddingCache } from '@evidence/ai';
import { Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';

/** How long a question's vector is kept. */
export const EMBEDDING_CACHE_TTL_SECONDS = 7 * 24 * 3600;

const logger = new Logger('EmbeddingCache');

const warn = (action: string, error: unknown) => {
  logger.warn(`${action} failed: ${error instanceof Error ? error.message : String(error)}`);
};

/**
 * Question vectors in Redis as float32 (the precision pgvector stores, about 6 KB each), keyed
 * by `queryCacheKey` under `${prefix}embed:`. Errors are a miss: the cache only saves money.
 */
export function createRedisEmbeddingCache(redis: Redis, keyPrefix: string): EmbeddingCache {
  const keyOf = (key: string) => `${keyPrefix}embed:${key}`;
  return {
    async get(key) {
      try {
        const bytes = await redis.getBuffer(keyOf(key));
        if (!bytes || bytes.byteLength % 4 !== 0) return null;
        // Copied out first: the client's buffer can be a slice of a larger one at an offset
        // that isn't a multiple of 4, which Float32Array refuses.
        const aligned = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        return Array.from(new Float32Array(aligned));
      } catch (error) {
        warn('Reading a cached embedding', error);
        return null;
      }
    },
    async set(key, vector) {
      try {
        const bytes = Buffer.from(new Float32Array(vector).buffer);
        await redis.set(keyOf(key), bytes, 'EX', EMBEDDING_CACHE_TTL_SECONDS);
      } catch (error) {
        warn('Caching an embedding', error);
      }
    },
  };
}
