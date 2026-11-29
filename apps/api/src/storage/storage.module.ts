import {
  DynamicModule,
  Global,
  Inject,
  Injectable,
  Module,
  OnApplicationShutdown,
} from '@nestjs/common';
import { ObjectStorage, ObjectStorageOptions } from './object-storage.js';

@Injectable()
class StorageShutdown implements OnApplicationShutdown {
  constructor(@Inject(ObjectStorage) private readonly storage: ObjectStorage) {}

  onApplicationShutdown(): void {
    this.storage.destroy();
  }
}

@Global()
@Module({})
export class StorageModule {
  static forRoot(options: ObjectStorageOptions): DynamicModule {
    return {
      module: StorageModule,
      providers: [
        { provide: ObjectStorage, useFactory: () => new ObjectStorage(options) },
        StorageShutdown,
      ],
      exports: [ObjectStorage],
    };
  }
}
