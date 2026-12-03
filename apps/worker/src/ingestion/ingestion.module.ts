import { createOpenAIEmbedder } from '@evidence/ai';
import { usageLimitsFromEnv } from '@evidence/shared';
import { createDb } from '@evidence/db';
import {
  INGEST_JOB_OPTIONS,
  INGESTION_DEAD_LETTER_QUEUE,
  INGESTION_QUEUE,
  MAINTENANCE_QUEUE,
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
import { Redis } from 'ioredis';
import type { WorkerEnv } from '../env.js';
import {
  SWEEP_EVERY_MS,
  SWEEP_JOB,
  sweepStaleVersions,
} from '../maintenance/sweep-stale-versions.js';
import { ObjectReader } from '../storage/object-reader.js';
import { createIngestionWorker, DeadLetter } from './ingestion.worker.js';

const ENV = Symbol('WORKER_ENV');

/**
 * Owns the ingestion and maintenance workers and everything they hold open: Postgres, Redis
 * and S3 clients, the dead-letter queue and the queue the sweep re-adds jobs to.
 */
@Injectable()
class IngestionRunner implements OnApplicationBootstrap, OnApplicationShutdown {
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
    this.database = createDb(env.DATABASE_URL, { max: env.INGESTION_CONCURRENCY + 2 });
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
    const maintenance = new Queue(MAINTENANCE_QUEUE, { connection: connection(), prefix });
    this.queues.push(deadLetter, ingestion, maintenance);

    this.workers.push(
      createIngestionWorker(
        {
          db,
          reader: this.reader,
          embedder: env.OPENAI_API_KEY
            ? createOpenAIEmbedder({ apiKey: env.OPENAI_API_KEY })
            : null,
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

    // One schedule however many worker processes run (BullMQ keeps a single scheduler by id).
    await maintenance.upsertJobScheduler(SWEEP_JOB, { every: SWEEP_EVERY_MS }, { name: SWEEP_JOB });
    this.workers.push(
      new Worker(
        MAINTENANCE_QUEUE,
        async (job) => {
          if (job.name !== SWEEP_JOB) throw new Error(`Unknown job ${job.name}`);
          const added = await sweepStaleVersions(db, ingestion);
          if (added > 0) this.logger.log(`Sweep re-queued ${added} stuck version(s)`);
          return { added };
        },
        { connection: connection(), prefix, concurrency: 1 },
      ),
    );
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
    };
  }
}
