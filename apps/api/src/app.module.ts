import type {
  EmbeddingCache,
  Embedder,
  RegistryProvider,
  Reranker,
  Tracing,
  UsageLimits,
} from '@evidence/ai';
import { chatProvidersFromEnv } from '@evidence/ai';
import type { ChatProvider } from '@evidence/shared';
import { usageLimitsFromEnv } from '@evidence/shared';
import { BeforeApplicationShutdown, DynamicModule, Module } from '@nestjs/common';
import { AuditModule } from './audit/audit.module.js';
import { EvalsModule } from './evals/evals.module.js';
import { AuthModule } from './auth/auth.module.js';
import { ChatModule } from './chat/chat.module.js';
import { ContractsModule } from './contracts/contracts.module.js';
import { DatabaseModule } from './database/database.module.js';
import { EmailSender } from './email/email-sender.js';
import { EmailModule } from './email/email.module.js';
import { DevMocksModule } from './dev-mocks/dev-mocks.module.js';
import {
  ApiEnv,
  apiDocsEnabled,
  authRateLimitEnabled,
  rateLimitEnabled,
  rateLimitsFromEnv,
  siteAccessEnabled,
  devMocksEnabled,
  emailTransport,
  socialProviderCredentials,
} from './env.js';
import { GroupsModule } from './groups/groups.module.js';
import { DocumentsModule } from './documents/documents.module.js';
import { HealthModule } from './health/health.module.js';
import { QueueModule } from './queue/queue.module.js';
import { RateLimitModule } from './rate-limit/rate-limit.module.js';
import { UsageLimitsModule } from './usage/usage-limits.module.js';
import { UsageModule } from './usage/usage.module.js';
import { DemoExpiryModule } from './demos/demo-expiry.module.js';
import type { RateLimitOptions } from './rate-limit/rate-limit.service.js';
import { RedisModule } from './redis/redis.module.js';
import { SearchModule } from './search/search.module.js';
import { SiteAccessModule } from './site-access/site-access.module.js';
import { SITE_ACCESS_CACHE_MS, type SiteAccessOptions } from './site-access/site-access.service.js';
import { StorageModule } from './storage/storage.module.js';
import { TenancyModule } from './tenancy/tenancy.module.js';
import { WorkspaceSettingsModule } from './workspace-settings/workspace-settings.module.js';

export interface AppModuleOptions {
  env: ApiEnv;
  /** Replaces the Resend/console sender, e.g. to capture emails in tests. */
  emailSender?: EmailSender;
  /** Replaces the OpenAI query embedder, e.g. with createFakeEmbedder() in tests. */
  embedder?: Embedder;
  /** Replaces the configured reranker (null: none), e.g. with createFakeReranker() in tests. */
  reranker?: Reranker | null;
  /** Replaces the real chat providers, e.g. with createFakeChatProviders() in tests. */
  chatProviders?: Partial<Record<ChatProvider, RegistryProvider>>;
  /** The AI SDK's retries per chat model before falling back; tests use 0. */
  chatMaxRetries?: number;
  /** Replaces the Redis cache of question vectors (null: none), e.g. a failing one in tests. */
  embeddingCache?: EmbeddingCache | null;
  /** Replaces the env's monthly usage limits, e.g. in tests (the object can be changed later). */
  usageLimits?: UsageLimits;
  /** Turns chat and search rate limits on in tests, with their own (tiny) limits. */
  rateLimits?: {
    enabled: boolean;
    limits?: Partial<RateLimitOptions['limits']>;
  };
  /** Turns the site access gate on in its own tests (off in every other test). */
  siteAccess?: Partial<Pick<SiteAccessOptions, 'enabled' | 'secret' | 'cacheMs'>>;
  /** Langfuse tracing from main.ts, flushed when the app shuts down. */
  tracing?: Tracing | null;
}

/**
 * Sends the spans still buffered when the app shuts down. It must run inside Nest's shutdown
 * hooks: after closing the app, `enableShutdownHooks` re-sends the signal and the process dies,
 * so a flush started after `app.close()` would be cut off.
 */
const tracingShutdown = (tracing: Tracing): BeforeApplicationShutdown => ({
  beforeApplicationShutdown: () => tracing.shutdown(),
});

@Module({})
export class AppModule {
  static register({
    env,
    emailSender,
    embedder,
    reranker,
    chatProviders,
    chatMaxRetries,
    rateLimits,
    usageLimits,
    embeddingCache,
    siteAccess,
    tracing,
  }: AppModuleOptions): DynamicModule {
    const clientIp = {
      header: env.CLIENT_IP_HEADER ?? 'x-forwarded-for',
      trustedProxies: env.TRUSTED_PROXIES,
    };
    return {
      module: AppModule,
      providers: tracing
        ? [{ provide: 'TRACING_SHUTDOWN', useValue: tracingShutdown(tracing) }]
        : [],
      imports: [
        DatabaseModule.forRoot({ url: env.DATABASE_URL }),
        RedisModule.forRoot({ url: env.REDIS_URL }),
        UsageLimitsModule.forRoot(usageLimits ?? usageLimitsFromEnv(env)),
        RateLimitModule.forRoot({
          enabled: rateLimits?.enabled ?? rateLimitEnabled(env),
          keyPrefix: env.REDIS_KEY_PREFIX,
          limits: { ...rateLimitsFromEnv(env), ...rateLimits?.limits },
        }),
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
          clientIp,
          socialProviders: socialProviderCredentials(env),
        }),
        SiteAccessModule.forRoot({
          enabled: siteAccess?.enabled ?? siteAccessEnabled(env),
          secret: siteAccess?.secret ?? env.SITE_ACCESS_SECRET,
          secureCookie: env.NODE_ENV === 'production',
          cacheMs: siteAccess?.cacheMs ?? SITE_ACCESS_CACHE_MS,
          clientIp,
        }),
        ContractsModule,
        TenancyModule,
        HealthModule,
        GroupsModule,
        DocumentsModule,
        AuditModule,
        UsageModule,
        // Tests start many apps: none of them runs the daily job.
        DemoExpiryModule.forRoot({
          enabled: env.NODE_ENV !== 'test',
          redisUrl: env.REDIS_URL,
          prefix: env.QUEUE_PREFIX,
        }),
        EvalsModule,
        SearchModule.forRoot({
          env,
          embedder,
          rerankerOverride: reranker,
          keyPrefix: env.REDIS_KEY_PREFIX,
          embeddingCache,
        }),
        WorkspaceSettingsModule.forRoot({
          providers: chatProviders ?? chatProvidersFromEnv(env),
        }),
        ChatModule.forRoot({ minRelevance: env.ANSWER_MIN_RELEVANCE, maxRetries: chatMaxRetries }),
        ...(devMocksEnabled(env) ? [DevMocksModule] : []),
      ],
    };
  }
}
