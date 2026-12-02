import type { Embedder, Reranker } from '@evidence/ai';
import { DynamicModule, Module } from '@nestjs/common';
import { AuthModule } from './auth/auth.module.js';
import { ContractsModule } from './contracts/contracts.module.js';
import { DatabaseModule } from './database/database.module.js';
import { EmailSender } from './email/email-sender.js';
import { EmailModule } from './email/email.module.js';
import { DevMocksModule } from './dev-mocks/dev-mocks.module.js';
import {
  ApiEnv,
  apiDocsEnabled,
  authRateLimitEnabled,
  devMocksEnabled,
  emailTransport,
  rerankerKind,
  socialProviderCredentials,
} from './env.js';
import { GroupsModule } from './groups/groups.module.js';
import { DocumentsModule } from './documents/documents.module.js';
import { HealthModule } from './health/health.module.js';
import { QueueModule } from './queue/queue.module.js';
import { RedisModule } from './redis/redis.module.js';
import { SearchModule } from './search/search.module.js';
import { StorageModule } from './storage/storage.module.js';
import { TenancyModule } from './tenancy/tenancy.module.js';

export interface AppModuleOptions {
  env: ApiEnv;
  /** Replaces the Resend/console sender, e.g. to capture emails in tests. */
  emailSender?: EmailSender;
  /** Replaces the OpenAI query embedder, e.g. with createFakeEmbedder() in tests. */
  embedder?: Embedder;
  /** Replaces the configured reranker (null: none), e.g. with createFakeReranker() in tests. */
  reranker?: Reranker | null;
}

@Module({})
export class AppModule {
  static register({ env, emailSender, embedder, reranker }: AppModuleOptions): DynamicModule {
    return {
      module: AppModule,
      imports: [
        DatabaseModule.forRoot({ url: env.DATABASE_URL }),
        RedisModule.forRoot({ url: env.REDIS_URL }),
        QueueModule.forRoot({ redisUrl: env.REDIS_URL, prefix: env.QUEUE_PREFIX }),
        StorageModule.forRoot({
          endpoint: env.S3_ENDPOINT,
          region: env.S3_REGION,
          bucket: env.S3_BUCKET,
          accessKeyId: env.S3_ACCESS_KEY_ID,
          secretAccessKey: env.S3_SECRET_ACCESS_KEY,
          forcePathStyle: env.S3_FORCE_PATH_STYLE,
        }),
        EmailModule.forRoot({
          transport: emailTransport(env),
          resendApiKey: env.RESEND_API_KEY,
          outboxDir: env.EMAIL_OUTBOX_DIR,
          from: env.EMAIL_FROM,
          sender: emailSender,
        }),
        AuthModule.forRoot({
          databaseUrl: env.AUTH_DATABASE_URL,
          secret: env.BETTER_AUTH_SECRET,
          baseUrl: env.BETTER_AUTH_URL,
          secureCookies: env.NODE_ENV === 'production',
          redisKeyPrefix: env.AUTH_REDIS_KEY_PREFIX,
          rateLimit: authRateLimitEnabled(env),
          openApiReference: apiDocsEnabled(env),
          clientIp: {
            header: env.CLIENT_IP_HEADER ?? 'x-forwarded-for',
            trustedProxies: env.TRUSTED_PROXIES,
          },
          socialProviders: socialProviderCredentials(env),
        }),
        ContractsModule,
        TenancyModule,
        HealthModule,
        GroupsModule,
        DocumentsModule,
        SearchModule.forRoot({
          openAiApiKey: env.OPENAI_API_KEY,
          fake: env.EMBEDDINGS_PROVIDER === 'fake',
          embedder,
          reranker: {
            kind: rerankerKind(env),
            cohereApiKey: env.COHERE_API_KEY,
            cohereModel: env.COHERE_RERANK_MODEL,
            usdPer1kSearches: env.RERANK_USD_PER_1K_SEARCHES,
          },
          rerankerOverride: reranker,
        }),
        ...(devMocksEnabled(env) ? [DevMocksModule] : []),
      ],
    };
  }
}
