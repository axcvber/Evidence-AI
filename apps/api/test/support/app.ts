import 'reflect-metadata';
import { Server } from 'node:http';
import { createFakeEmbedder, createFakeReranker, Embedder, Reranker } from '@evidence/ai';
import { Type } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { AppModule } from '../../src/app.module.js';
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
      }),
    ],
    controllers: options.controllers ?? [],
  }).compile();

  const app = moduleRef.createNestApplication<NestExpressApplication>({
    bodyParser: false,
    logger: false,
  });
  configureApp(app, { docs: options.docs ?? false });
  await app.listen(0);
  return { app, server: app.getHttpServer(), emails, env };
}
