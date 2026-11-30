import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { loadWorkerEnv } from './env.js';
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

  const app = await NestFactory.createApplicationContext(WorkerModule.register(env));
  const logger = new Logger('Worker');
  logger.log(`Worker ready (ingestion concurrency ${env.INGESTION_CONCURRENCY})`);
  if (!env.OPENAI_API_KEY) {
    logger.warn(
      'OPENAI_API_KEY is not set: uploaded documents will fail with "indexing isn\'t configured"',
    );
  }

  // The BullMQ worker's Redis connection keeps the process alive until a signal arrives.
  const signal = await waitForShutdownSignal();
  logger.log(`Received ${signal}, shutting down`);
  await app.close();
}

bootstrap().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
