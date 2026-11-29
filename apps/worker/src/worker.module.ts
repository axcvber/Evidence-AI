import { DynamicModule, Module } from '@nestjs/common';
import type { WorkerEnv } from './env.js';
import { IngestionModule } from './ingestion/ingestion.module.js';

/** BullMQ processors; re-indexing and eval runs join ingestion in later phases. */
@Module({})
export class WorkerModule {
  static register(env: WorkerEnv): DynamicModule {
    return { module: WorkerModule, imports: [IngestionModule.forRoot(env)] };
  }
}
