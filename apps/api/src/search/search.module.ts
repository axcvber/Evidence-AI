import type { EmbeddingCache } from '@evidence/ai';
import {
  createCohereReranker,
  createFakeEmbedder,
  createFakeReranker,
  createOpenAIEmbedder,
  Embedder,
  Reranker,
} from '@evidence/ai';
import { DynamicModule, Module } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { REDIS } from '../redis/redis.module.js';
import { createRedisEmbeddingCache } from './redis-embedding-cache.js';
import { SearchController } from './search.controller.js';
import { EMBEDDER, EMBEDDING_CACHE, RERANKER, SearchService } from './search.service.js';

export interface SearchModuleOptions {
  openAiApiKey?: string | undefined;
  /** Deterministic hash vectors instead of OpenAI (EMBEDDINGS_PROVIDER=fake, never production). */
  fake?: boolean;
  /** Replaces the OpenAI embedder, e.g. with createFakeEmbedder() in tests. */
  embedder?: Embedder | undefined;
  reranker: {
    kind: 'cohere' | 'fake' | 'none';
    cohereApiKey?: string | undefined;
    cohereModel?: string | undefined;
    usdPer1kSearches?: number | undefined;
  };
  /** Replaces the configured reranker (null: none), e.g. with createFakeReranker() in tests. */
  rerankerOverride?: Reranker | null | undefined;
  /** Prefix of the query embedding cache's Redis keys (REDIS_KEY_PREFIX). */
  keyPrefix: string;
  /** Replaces the Redis cache of question vectors (null: none), e.g. a failing one in tests. */
  embeddingCache?: EmbeddingCache | null | undefined;
}

function createReranker(options: SearchModuleOptions['reranker']): Reranker | null {
  if (options.kind === 'fake') return createFakeReranker();
  if (options.kind === 'cohere' && options.cohereApiKey) {
    return createCohereReranker({
      apiKey: options.cohereApiKey,
      model: options.cohereModel,
      usdPerSearchUnit: (options.usdPer1kSearches ?? 0) / 1000,
    });
  }
  return null;
}

@Module({})
export class SearchModule {
  static forRoot(options: SearchModuleOptions): DynamicModule {
    const embedder =
      options.embedder ??
      (options.fake
        ? createFakeEmbedder()
        : options.openAiApiKey
          ? createOpenAIEmbedder({ apiKey: options.openAiApiKey })
          : null);
    const reranker =
      options.rerankerOverride === undefined
        ? createReranker(options.reranker)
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
