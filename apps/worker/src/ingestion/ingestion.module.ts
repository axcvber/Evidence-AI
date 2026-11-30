import { createOpenAIEmbedder } from '@evidence/ai';
import { createDb } from '@evidence/db';
import {
  DynamicModule,
  Inject,
  Injectable,
  Module,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';
import { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import type { WorkerEnv } from '../env.js';
import { ObjectReader } from '../storage/object-reader.js';
import { createIngestionWorker } from './ingestion.worker.js';

const ENV = Symbol('WORKER_ENV');

/** Owns the ingestion worker and everything it holds open: Postgres, Redis and S3 clients. */
@Injectable()
class IngestionRunner implements OnApplicationBootstrap, OnApplicationShutdown {
  private worker?: Worker;
  private connection?: Redis;
  private database?: ReturnType<typeof createDb>;
  private reader?: ObjectReader;

  constructor(@Inject(ENV) private readonly env: WorkerEnv) {}

  onApplicationBootstrap(): void {
    const env = this.env;
    // Connects as evidence_app, so every job query is subject to RLS.
    this.database = createDb(env.DATABASE_URL, { max: env.INGESTION_CONCURRENCY + 1 });
    this.reader = new ObjectReader({
      endpoint: env.S3_ENDPOINT,
      region: env.S3_REGION,
      bucket: env.S3_BUCKET,
      accessKeyId: env.S3_ACCESS_KEY_ID,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY,
      forcePathStyle: env.S3_FORCE_PATH_STYLE,
    });
    // BullMQ workers block on Redis, so they require maxRetriesPerRequest: null.
    this.connection = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
    this.worker = createIngestionWorker(
      {
        db: this.database.db,
        reader: this.reader,
        embedder: env.OPENAI_API_KEY ? createOpenAIEmbedder({ apiKey: env.OPENAI_API_KEY }) : null,
        chunking: {
          minTokens: env.CHUNK_MIN_TOKENS,
          maxTokens: env.CHUNK_MAX_TOKENS,
          overlapTokens: env.CHUNK_OVERLAP_TOKENS,
        },
      },
      {
        connection: this.connection,
        prefix: env.QUEUE_PREFIX,
        concurrency: env.INGESTION_CONCURRENCY,
      },
    );
  }

  async onApplicationShutdown(): Promise<void> {
    // Lets running jobs finish before the connections close.
    await this.worker?.close();
    await this.connection?.quit().catch(() => this.connection?.disconnect());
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
