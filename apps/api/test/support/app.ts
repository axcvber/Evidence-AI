import 'reflect-metadata';
import { Server } from 'node:http';
import {
  createFakeChatProviders,
  createFakeEmbedder,
  createFakeReranker,
  Embedder,
  RegistryProvider,
  Reranker,
} from '@evidence/ai';
import type { ChatProvider } from '@evidence/shared';
import { type LoggerService, Type } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { AppModule, type AppModuleOptions } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { ApiEnv } from '../../src/env.js';
import { MemoryEmailSender } from './memory-email-sender.js';
import { testApiEnv } from './env.js';

export interface TestApp {
  app: NestExpressApplication;
  server: Server;
  emails: MemoryEmailSender;
  env: ApiEnv;
}

/** Builds the API exactly like main.ts does, with emails captured in memory. */
export async function createTestApp(
  options: {
    docs?: boolean;
    controllers?: Type[];
    env?: ApiEnv;
    emails?: MemoryEmailSender;
    /** Defaults to a fake embedder, so tests never call OpenAI; null means none configured. */
    embedder?: Embedder | null;
    /** Defaults to a fake reranker, so tests never call Cohere; null means none configured. */
    reranker?: Reranker | null;
    /** Defaults to fake providers for every chat model, so tests never call a provider. */
    chatProviders?: Partial<Record<ChatProvider, RegistryProvider>>;
    /** Chat and search rate limits are off in tests unless given here. */
    rateLimits?: AppModuleOptions['rateLimits'];
    /** Replaces the Redis cache of question vectors (null: none). */
    embeddingCache?: AppModuleOptions['embeddingCache'];
    /** Logs are off in tests unless a logger is given here. */
    logger?: LoggerService;
    /** The site access gate is off in tests unless turned on here. */
    siteAccess?: AppModuleOptions['siteAccess'];
  } = {},
): Promise<TestApp> {
  const emails = options.emails ?? new MemoryEmailSender();
  const env = options.env ?? testApiEnv();
  const moduleRef = await Test.createTestingModule({
    imports: [
      AppModule.register({
        env,
        emailSender: emails,
        embedder:
          options.embedder === null ? undefined : (options.embedder ?? createFakeEmbedder()),
        reranker: options.reranker === undefined ? createFakeReranker() : options.reranker,
        chatProviders: options.chatProviders ?? createFakeChatProviders().providers,
        // Fallbacks happen at once instead of after the AI SDK's backoff.
        chatMaxRetries: 0,
        rateLimits: options.rateLimits,
        embeddingCache: options.embeddingCache,
        siteAccess: options.siteAccess ?? { enabled: false },
      }),
    ],
    controllers: options.controllers ?? [],
  }).compile();

  const app = moduleRef.createNestApplication<NestExpressApplication>({
    bodyParser: false,
    logger: options.logger ?? false,
  });
  configureApp(app, { docs: options.docs ?? false, appOrigin: env.BETTER_AUTH_URL });
  await app.listen(0);
  return { app, server: app.getHttpServer(), emails, env };
}
