import type { Embedder, EmbeddingCache, Reranker } from '@evidence/ai';
import { embedderFromEnv, rerankerFromEnv } from '@evidence/ai';
import type { AiEnv } from '@evidence/shared';
import { DynamicModule, Module } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { REDIS } from '../redis/redis.module.js';
import { createRedisEmbeddingCache } from './redis-embedding-cache.js';
import { SearchController } from './search.controller.js';
import { EMBEDDER, EMBEDDING_CACHE, RERANKER, SearchService } from './search.service.js';

export interface SearchModuleOptions {
  /** The AI variables: which embedder and reranker to build (`embedderFromEnv`, `rerankerFromEnv`). */
  env: AiEnv;
  /** Replaces the configured embedder, e.g. with createFakeEmbedder() in tests. */
  embedder?: Embedder | undefined;
  /** Replaces the configured reranker (null: none), e.g. with createFakeReranker() in tests. */
  rerankerOverride?: Reranker | null | undefined;
  /** Prefix of the query embedding cache's Redis keys (REDIS_KEY_PREFIX). */
  keyPrefix: string;
  /** Replaces the Redis cache of question vectors (null: none), e.g. a failing one in tests. */
  embeddingCache?: EmbeddingCache | null | undefined;
}

@Module({})
export class SearchModule {
  static forRoot(options: SearchModuleOptions): DynamicModule {
    const embedder = options.embedder ?? embedderFromEnv(options.env);
    const reranker =
      options.rerankerOverride === undefined
        ? rerankerFromEnv(options.env)
        : options.rerankerOverride;
    return {
      module: SearchModule,
      // Chat retrieves through the same service.
      global: true,
      controllers: [SearchController],
      providers: [
        { provide: EMBEDDER, useValue: embedder },
        { provide: RERANKER, useValue: reranker },
        {
          provide: EMBEDDING_CACHE,
          useFactory: (redis: Redis) =>
            options.embeddingCache === undefined
              ? createRedisEmbeddingCache(redis, options.keyPrefix)
              : options.embeddingCache,
          inject: [REDIS],
        },
        SearchService,
      ],
      exports: [SearchService],
    };
  }
}
