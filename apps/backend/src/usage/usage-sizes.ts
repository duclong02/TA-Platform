// Sizes behind the usage indicator (T-051, BE-044), from our own records, not a bucket listing:
// the database's size, the CV files with their PDF renditions (decision #28), the incoming uploads
// as the last daily maintenance measured them, and the kept backups (BE-045). Shared by getUsage
// and the daily maintenance record in usage_counters.
import { Inject, Injectable } from '@nestjs/common';
import { DATABASE, type Database } from '../database/database.module.js';
import { BackupRecords } from './backup-records.js';

@Injectable()
export class UsageSizes {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(BackupRecords) private readonly backups: BackupRecords,
  ) {}

  async databaseBytes(): Promise<number> {
    const rows = await this.db.$queryRaw<{ bytes: bigint }[]>`
      SELECT pg_database_size(current_database()) AS bytes`;
    const bytes = rows[0]?.bytes;
    if (bytes === undefined) throw new Error('pg_database_size returned no row');
    return Number(bytes);
  }

  async cvFilesBytes(): Promise<number> {
    const { _sum } = await this.db.cvFile.aggregate({
      _sum: { sizeBytes: true, renditionSizeBytes: true },
    });
    return (_sum.sizeBytes ?? 0) + (_sum.renditionSizeBytes ?? 0);
  }

  async incomingBytes(): Promise<number> {
    const last = await this.db.usageCounter.findFirst({
      orderBy: [{ measuredAt: 'desc' }, { id: 'desc' }],
      select: { incomingBytes: true },
    });
    return Number(last?.incomingBytes ?? 0n);
  }

  backupsBytes(): Promise<number> {
    return this.backups.retainedDumpBytes();
  }

  lastBackupAt(): Promise<Date | null> {
    return this.backups.lastBackupAt();
  }
}
