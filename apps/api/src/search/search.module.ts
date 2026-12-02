import { createFakeEmbedder, createOpenAIEmbedder, Embedder } from '@evidence/ai';
import { DynamicModule, Module } from '@nestjs/common';
import { SearchController } from './search.controller.js';
import { EMBEDDER, SearchService } from './search.service.js';

export interface SearchModuleOptions {
  openAiApiKey?: string | undefined;
  /** Deterministic hash vectors instead of OpenAI (EMBEDDINGS_PROVIDER=fake, never production). */
  fake?: boolean;
  /** Replaces the OpenAI embedder, e.g. with createFakeEmbedder() in tests. */
  embedder?: Embedder | undefined;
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
    return {
      module: SearchModule,
      controllers: [SearchController],
      providers: [{ provide: EMBEDDER, useValue: embedder }, SearchService],
    };
  }
}
