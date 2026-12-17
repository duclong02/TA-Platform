// T-033: the ObjectStorage of this process, chosen by STORAGE_ADAPTER (config.ts refuses `local`
// in staging and production).
import { Global, Module, type DynamicModule } from '@nestjs/common';
import { Clock } from '../clock/clock.js';
import type { AppConfig } from '../config/config.js';
import { checkStorageSecrets, type AppSecrets } from '../config/secrets.js';
import { LocalStorage } from './local-storage.js';
import { ObjectStorage } from './object-storage.js';
import { R2Storage } from './r2-storage.js';

export function createStorage(config: AppConfig, secrets: AppSecrets, clock: Clock): ObjectStorage {
  if (config.storageAdapter === 'local') {
    return new LocalStorage({
      dir: config.storageLocalDir,
      bucket: config.storageBucket,
      publicOrigin: config.storagePublicOrigin,
      corsOrigins: [config.frontendOrigin],
      clock,
    });
  }
  checkStorageSecrets(config, secrets); // main.ts already refused this at start-up
  if (secrets.r2AccessKeyId === undefined || secrets.r2SecretAccessKey === undefined)
    throw new Error('unreachable: R2 credentials checked above');
  return new R2Storage({
    endpoint: config.storageEndpoint ?? `https://${config.r2AccountId}.r2.cloudflarestorage.com`,
    bucket: config.storageBucket,
    credentials: {
      accessKeyId: secrets.r2AccessKeyId,
      secretAccessKey: secrets.r2SecretAccessKey,
    },
    clock,
  });
}

@Global()
@Module({})
export class StorageModule {
  static forRoot(config: AppConfig, secrets: AppSecrets): DynamicModule {
    return {
      module: StorageModule,
      providers: [
        {
          provide: ObjectStorage,
          inject: [Clock],
          useFactory: (clock: Clock) => createStorage(config, secrets, clock),
        },
      ],
      exports: [ObjectStorage],
    };
  }
}
