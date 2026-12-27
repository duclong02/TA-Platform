// What the usage indicator needs to know about backups (BE-044, BE-045): read from `backup_runs`,
// which only the backup job writes (T-053, migration 0012). The api and the worker hold no token
// for the backups bucket, so each successful run records the bytes it left there.
import { Inject, Injectable } from '@nestjs/common';
import { DATABASE, type Database } from '../database/database.module.js';

export abstract class BackupRecords {
  /** Bytes of the dumps that are kept (at most the 7 newest, ADR-0012). */
  abstract retainedDumpBytes(): Promise<number>;
  /** When the newest successful backup ran; null when there is none. */
  abstract lastBackupAt(): Promise<Date | null>;
}

@Injectable()
export class BackupRunRecords extends BackupRecords {
  constructor(@Inject(DATABASE) private readonly db: Database) {
    super();
  }

  private newest() {
    return this.db.backupRun.findFirst({
      where: { result: 'ok', kind: { in: ['dump', 'copy_unchanged'] } },
      orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
      select: { startedAt: true, keptBytes: true },
    });
  }

  async retainedDumpBytes(): Promise<number> {
    return Number((await this.newest())?.keptBytes ?? 0n);
  }

  async lastBackupAt(): Promise<Date | null> {
    return (await this.newest())?.startedAt ?? null;
  }
}
