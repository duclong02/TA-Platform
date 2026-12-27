// The size sources, for the api (getUsage) and the worker (maintenance record).
import { Module } from '@nestjs/common';
import { BackupRecords, BackupRunRecords } from './backup-records.js';
import { UsageSizes } from './usage-sizes.js';

@Module({
  providers: [UsageSizes, { provide: BackupRecords, useClass: BackupRunRecords }],
  exports: [UsageSizes],
})
export class UsageSizesModule {}
