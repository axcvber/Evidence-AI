import 'reflect-metadata';
import { startTracing } from '@evidence/ai';
import { logFormat } from '@evidence/shared';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { configureApp } from './app.setup.js';
import { createLogger } from './common/logger.js';
import { API_DOCS_PATH } from './docs/api-docs.js';
import { apiDocsEnabled, loadApiEnv } from './env.js';

async function bootstrap(): Promise<void> {
  // Validate before anything else so a misconfigured deploy fails at startup, not on first use.
  const env = loadApiEnv();
  // Before any AI call, so their spans reach Langfuse.
  const tracing = startTracing({
    baseUrl: env.LANGFUSE_BASE_URL,
    publicKey: env.LANGFUSE_PUBLIC_KEY,
    secretKey: env.LANGFUSE_SECRET_KEY,
    enabled: env.LANGFUSE_ENABLED,
    environment: env.NODE_ENV,
  });

  const app = await NestFactory.create<NestExpressApplication>(
    AppModule.register({ env, tracing }),
    { bodyParser: false, logger: createLogger(logFormat(env)) },
  );
  const docs = apiDocsEnabled(env);
  configureApp(app, { docs, appOrigin: env.BETTER_AUTH_URL });

  if (env.NODE_ENV === 'production' && env.LANGFUSE_ENABLED === false) {
    new Logger('Tracing').warn('LANGFUSE_ENABLED is false: AI calls are not traced');
  }
  await app.listen(env.PORT);
  if (docs)
    new Logger('ApiDocs').log(`Swagger UI on http://localhost:${env.PORT}/${API_DOCS_PATH}`);
  // On SIGINT/SIGTERM, Nest's shutdown hooks (configureApp) close the app and flush tracing.
}

bootstrap().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
