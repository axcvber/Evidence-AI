import { createAiProviders } from '@evidence/ai';
import { usageLimitsFromEnv } from '@evidence/shared';
import { createDb } from '@evidence/db';
import {
  DOCUMENT_ACL_QUEUE,
  INGEST_JOB_OPTIONS,
  INGESTION_DEAD_LETTER_QUEUE,
  INGESTION_QUEUE,
  MAINTENANCE_QUEUE,
  REINDEX_ACL_JOB_OPTIONS,
} from '@evidence/shared';
import {
  DynamicModule,
  Inject,
  Injectable,
  Logger,
  Module,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import { sql } from 'drizzle-orm';
import { probe, type Readiness } from '../health.js';
import { LoggedWorker } from '../logger.js';
import { Redis } from 'ioredis';
import { createReindexAclWorker } from '../acl/reindex-acl.worker.js';
import { createEvalRunWorker } from '../evals/eval-run.worker.js';
import type { WorkerEnv } from '../env.js';
import { sweepAclPending } from '../maintenance/sweep-acl-pending.js';
import {
  SWEEP_EVERY_MS,
  SWEEP_JOB,
  sweepStaleVersions,
} from '../maintenance/sweep-stale-versions.js';
import { ObjectReader } from '../storage/object-reader.js';
import { createIngestionWorker, DeadLetter } from './ingestion.worker.js';

const ENV = Symbol('WORKER_ENV');
/** Sharing changes are short single-transaction jobs; a couple at a time is plenty. */
const ACL_CONCURRENCY = 2;
/** One eval run at a time, answering up to 8 cases at once (evalRunConfigSchema.concurrency). */
const EVAL_CONNECTIONS = 8;

/**
 * Owns the ingestion, sharing (ACL copy), eval run and maintenance workers and everything they hold
 * open: Postgres, Redis and S3 clients, the dead-letter queue and the queues the sweep
 * re-adds jobs to.
 */
@Injectable()
export class IngestionRunner implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('Ingestion');
  private workers: Worker[] = [];
  private queues: Queue[] = [];
  private connections: Redis[] = [];
  private database?: ReturnType<typeof createDb>;
  private reader?: ObjectReader;

  constructor(@Inject(ENV) private readonly env: WorkerEnv) {}

  async onApplicationBootstrap(): Promise<void> {
    const env = this.env;
    // Connects as evidence_app, so every job query is subject to RLS.
    this.database = createDb(env.DATABASE_URL, {
      max: env.INGESTION_CONCURRENCY + ACL_CONCURRENCY + EVAL_CONNECTIONS + 2,
    });
    const db = this.database.db;
    this.reader = new ObjectReader({
      endpoint: env.S3_ENDPOINT,
      region: env.S3_REGION,
      bucket: env.S3_BUCKET,
      accessKeyId: env.S3_ACCESS_KEY_ID,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY,
      forcePathStyle: env.S3_FORCE_PATH_STYLE,
    });
    // BullMQ workers block on Redis, so they require maxRetriesPerRequest: null.
    const connection = () => {
      const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
      this.connections.push(redis);
      return redis;
    };
    const prefix = env.QUEUE_PREFIX;

    const deadLetter = new Queue<DeadLetter>(INGESTION_DEAD_LETTER_QUEUE, {
      connection: connection(),
      prefix,
    });
    const ingestion = new Queue(INGESTION_QUEUE, {
      connection: connection(),
      prefix,
      defaultJobOptions: INGEST_JOB_OPTIONS,
    });
    const documentAcl = new Queue(DOCUMENT_ACL_QUEUE, {
      connection: connection(),
      prefix,
      defaultJobOptions: REINDEX_ACL_JOB_OPTIONS,
    });
    const maintenance = new Queue(MAINTENANCE_QUEUE, { connection: connection(), prefix });
    this.queues.push(deadLetter, ingestion, documentAcl, maintenance);

    const ai = createAiProviders(env);
    this.workers.push(
      createIngestionWorker(
        {
          db,
          reader: this.reader,
          embedder: ai.embedder,
          limits: usageLimitsFromEnv(env),
          chunking: {
            minTokens: env.CHUNK_MIN_TOKENS,
            maxTokens: env.CHUNK_MAX_TOKENS,
            overlapTokens: env.CHUNK_OVERLAP_TOKENS,
          },
        },
        { connection: connection(), prefix, concurrency: env.INGESTION_CONCURRENCY, deadLetter },
        this.logger,
      ),
    );

    this.workers.push(
      createReindexAclWorker(db, {
        connection: connection(),
        prefix,
        concurrency: ACL_CONCURRENCY,
      }),
    );

    this.workers.push(
      createEvalRunWorker(
        { db, ...ai, limits: usageLimitsFromEnv(env), minRelevance: env.ANSWER_MIN_RELEVANCE },
        { connection: connection(), prefix },
      ),
    );

    // One schedule however many worker processes run (BullMQ keeps a single scheduler by id).
    await maintenance.upsertJobScheduler(SWEEP_JOB, { every: SWEEP_EVERY_MS }, { name: SWEEP_JOB });
    this.workers.push(
      new LoggedWorker(
        MAINTENANCE_QUEUE,
        async (job) => {
          if (job.name !== SWEEP_JOB) throw new Error(`Unknown job ${job.name}`);
          const added = await sweepStaleVersions(db, ingestion);
          if (added > 0) this.logger.log(`Sweep re-queued ${added} stuck version(s)`);
          const aclAdded = await sweepAclPending(db, documentAcl);
          if (aclAdded > 0) this.logger.log(`Sweep re-queued ${aclAdded} sharing change(s)`);
          return { added, aclAdded };
        },
        { connection: connection(), prefix, concurrency: 1 },
      ),
    );
  }

  /** For the health endpoint: can it reach Postgres and Redis, and are its workers running? */
  async readiness(): Promise<Readiness> {
    const [database, redis] = await Promise.all([
      probe(() => this.database?.db.execute(sql`select 1`) ?? Promise.reject(new Error('no db'))),
      probe(() => this.connections[0]?.ping() ?? Promise.reject(new Error('no redis'))),
    ]);
    const running = this.workers.length > 0 && this.workers.every((worker) => worker.isRunning());
    return { database, redis, workers: running ? 'ok' : 'error' };
  }

  async onApplicationShutdown(): Promise<void> {
    // Workers first, so running jobs finish before their queues and connections close.
    await Promise.all(this.workers.map((worker) => worker.close()));
    await Promise.all(this.queues.map((queue) => queue.close()));
    await Promise.all(
      this.connections.map((redis) =>
        redis.quit().catch(() => {
          redis.disconnect();
        }),
      ),
    );
    await this.database?.pool.end();
    this.reader?.destroy();
  }
}

@Module({})
export class IngestionModule {
  static forRoot(env: WorkerEnv): DynamicModule {
    return {
      module: IngestionModule,
      providers: [{ provide: ENV, useValue: env }, IngestionRunner],
      exports: [IngestionRunner],
    };
  }
}
