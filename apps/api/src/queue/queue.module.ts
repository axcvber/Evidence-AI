import {
  DOCUMENT_ACL_QUEUE,
  EVAL_RUNS_QUEUE,
  INGEST_JOB_OPTIONS,
  INGESTION_QUEUE,
  REINDEX_ACL_JOB_OPTIONS,
  RUN_EVAL_JOB_OPTIONS,
} from '@evidence/shared';
import {
  DynamicModule,
  Global,
  Inject,
  Injectable,
  Module,
  OnApplicationShutdown,
} from '@nestjs/common';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';

/** Injection token for the BullMQ ingestion queue (the worker processes it). */
export const INGESTION = Symbol('INGESTION_QUEUE');
/** Injection token for the queue that copies sharing changes onto chunks (the worker). */
export const DOCUMENT_ACL = Symbol('DOCUMENT_ACL_QUEUE');
/** Injection token for the queue of eval runs (the worker runs them). */
export const EVAL_RUNS = Symbol('EVAL_RUNS_QUEUE');
const QUEUE_CONNECTION = Symbol('QUEUE_CONNECTION');

export interface QueueModuleOptions {
  redisUrl: string;
  /** Redis key prefix of every queue; the worker must use the same one. */
  prefix: string;
}

@Injectable()
class QueueShutdown implements OnApplicationShutdown {
  constructor(
    @Inject(INGESTION) private readonly ingestion: Queue,
    @Inject(DOCUMENT_ACL) private readonly documentAcl: Queue,
    @Inject(EVAL_RUNS) private readonly evalRuns: Queue,
    @Inject(QUEUE_CONNECTION) private readonly connection: Redis,
  ) {}

  async onApplicationShutdown(): Promise<void> {
    await Promise.all([this.ingestion.close(), this.documentAcl.close(), this.evalRuns.close()]);
    // BullMQ doesn't close a connection it was given.
    await this.connection.quit().catch(() => {
      this.connection.disconnect();
    });
  }
}

@Global()
@Module({})
export class QueueModule {
  static forRoot(options: QueueModuleOptions): DynamicModule {
    return {
      module: QueueModule,
      providers: [
        // Its own connection: BullMQ needs settings the fail-fast session client doesn't use.
        { provide: QUEUE_CONNECTION, useFactory: () => new Redis(options.redisUrl) },
        {
          provide: INGESTION,
          inject: [QUEUE_CONNECTION],
          useFactory: (connection: Redis) =>
            new Queue(INGESTION_QUEUE, {
              connection,
              prefix: options.prefix,
              defaultJobOptions: INGEST_JOB_OPTIONS,
            }),
        },
        {
          provide: DOCUMENT_ACL,
          inject: [QUEUE_CONNECTION],
          useFactory: (connection: Redis) =>
            new Queue(DOCUMENT_ACL_QUEUE, {
              connection,
              prefix: options.prefix,
              defaultJobOptions: REINDEX_ACL_JOB_OPTIONS,
            }),
        },
        {
          provide: EVAL_RUNS,
          inject: [QUEUE_CONNECTION],
          useFactory: (connection: Redis) =>
            new Queue(EVAL_RUNS_QUEUE, {
              connection,
              prefix: options.prefix,
              defaultJobOptions: RUN_EVAL_JOB_OPTIONS,
            }),
        },
        QueueShutdown,
      ],
      exports: [INGESTION, DOCUMENT_ACL, EVAL_RUNS],
    };
  }
}
