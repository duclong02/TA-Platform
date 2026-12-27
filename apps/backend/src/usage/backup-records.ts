// What the usage indicator needs to know about backups (BE-044, BE-045). The records are the
// `backup_runs` table, which the backup job's migration creates (T-053); T-053 replaces
// NoBackupRecords in usage-sizes.module.ts with a reader of that table. Until then no backup
// exists, so none is counted and the last backup time is null.
import { Injectable } from '@nestjs/common';

export abstract class BackupRecords {
  /** Bytes of the dumps that are kept (the 7 newest, ADR-0012). */
  abstract retainedDumpBytes(): Promise<number>;
  /** When the newest successful backup ran; null when there is none. */
  abstract lastBackupAt(): Promise<Date | null>;
}

@Injectable()
export class NoBackupRecords extends BackupRecords {
  retainedDumpBytes(): Promise<number> {
    return Promise.resolve(0);
  }
  lastBackupAt(): Promise<Date | null> {
    return Promise.resolve(null);
  }
}
