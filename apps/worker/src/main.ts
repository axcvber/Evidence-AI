import 'reflect-metadata';
import { startTracing } from '@evidence/ai';
import { logFormat } from '@evidence/shared';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { loadWorkerEnv } from './env.js';
import { startHealthServer } from './health.js';
import { IngestionRunner } from './ingestion/ingestion.module.js';
import { createLogger } from './logger.js';
import { WorkerModule } from './worker.module.js';

function waitForShutdownSignal(): Promise<NodeJS.Signals> {
  return new Promise((resolve) => {
    process.once('SIGINT', resolve);
    process.once('SIGTERM', resolve);
  });
}

async function bootstrap(): Promise<void> {
  // Validate before anything else so a misconfigured deploy fails at startup, not on first job.
  const env = loadWorkerEnv();
  // Before any job runs, so embedding spans reach Langfuse.
  const tracing = startTracing({
    baseUrl: env.LANGFUSE_BASE_URL,
    publicKey: env.LANGFUSE_PUBLIC_KEY,
    secretKey: env.LANGFUSE_SECRET_KEY,
    enabled: env.LANGFUSE_ENABLED,
    environment: env.NODE_ENV,
  });

  const app = await NestFactory.createApplicationContext(WorkerModule.register(env), {
    logger: createLogger(logFormat(env)),
  });
  const logger = new Logger('Worker');
  const runner = app.get(IngestionRunner, { strict: false });
  const health = await startHealthServer(env.WORKER_HEALTH_PORT, () => runner.readiness());
  logger.log(
    `Worker ready (ingestion concurrency ${env.INGESTION_CONCURRENCY}, health on :${env.WORKER_HEALTH_PORT})`,
  );
  if (env.NODE_ENV === 'production' && env.LANGFUSE_ENABLED === false) {
    logger.warn('LANGFUSE_ENABLED is false: AI calls are not traced');
  }
  if (!env.OPENAI_API_KEY) {
    logger.warn(
      'OPENAI_API_KEY is not set: uploaded documents will fail with "indexing isn\'t configured"',
    );
  }

  // The BullMQ worker's Redis connection keeps the process alive until a signal arrives.
  const signal = await waitForShutdownSignal();
  logger.log(`Received ${signal}, shutting down`);
  health.close();
  // Flush traces before closing: with the connections closed, Node could exit mid-flush.
  await tracing?.shutdown();
  await app.close();
}

bootstrap().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
