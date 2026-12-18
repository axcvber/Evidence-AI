import type { Database } from '@evidence/db';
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
import type { Auth } from '../auth/better-auth/auth.js';
import { AUTH, AUTH_DB } from '../auth/auth.module.js';
import { DATABASE } from '../database/database.module.js';
import { ObjectStorage } from '../storage/object-storage.js';
import { expireDemos } from './demos.js';

// The daily job that deletes expired user demos (PHASES 5.6). It runs in the API because the
// API already holds what a deletion needs (the auth connection for accounts, workspaces and
// codes, and storage), so the worker gets no extra database access. BullMQ's job scheduler
// creates one job a day however many API processes run, and one process takes it.

export const DEMO_EXPIRY_QUEUE = 'demo-expiry';
/** Every day at 03:00 UTC. */
const DAILY = { pattern: '0 3 * * *', tz: 'UTC' };

export interface DemoExpiryOptions {
  enabled: boolean;
  redisUrl: string;
  /** The same queue prefix as the API's other queues. */
  prefix: string;
}

const OPTIONS = Symbol('DEMO_EXPIRY_OPTIONS');

@Injectable()
class DemoExpiry implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('DemoExpiry');
  private connection: Redis | null = null;
  private queue: Queue | null = null;
  private worker: Worker | null = null;

  constructor(
    @Inject(OPTIONS) private readonly options: DemoExpiryOptions,
    @Inject(DATABASE) private readonly db: Database,
    @Inject(AUTH_DB) private readonly authDb: Database,
    @Inject(AUTH) private readonly auth: Auth,
    private readonly storage: ObjectStorage,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (!this.options.enabled) return;
    // BullMQ workers need a connection that retries blocking commands forever.
    this.connection = new Redis(this.options.redisUrl, { maxRetriesPerRequest: null });
    const connection = this.connection;
    const prefix = this.options.prefix;
    this.queue = new Queue(DEMO_EXPIRY_QUEUE, { connection, prefix });
    await this.queue.upsertJobScheduler('daily', DAILY, { name: 'expire-demos' });
    this.worker = new Worker(DEMO_EXPIRY_QUEUE, () => this.expire(), {
      connection,
      prefix,
      concurrency: 1,
    });
    this.worker.on('failed', (_, error) => {
      this.logger.error(`Deleting expired demos failed: ${error.message}`);
    });
  }

  private async expire(): Promise<void> {
    const deps = { db: this.db, authDb: this.authDb, auth: this.auth, storage: this.storage };
    const users = await expireDemos(deps);
    if (users.length > 0) this.logger.log(`Deleted ${String(users.length)} expired demo(s)`);
  }

  async onApplicationShutdown(): Promise<void> {
    await this.worker?.close();
    await this.queue?.close();
    await this.connection?.quit().catch(() => this.connection?.disconnect());
  }
}

@Module({})
export class DemoExpiryModule {
  static forRoot(options: DemoExpiryOptions): DynamicModule {
    return {
      module: DemoExpiryModule,
      providers: [{ provide: OPTIONS, useValue: options }, DemoExpiry],
    };
  }
}
