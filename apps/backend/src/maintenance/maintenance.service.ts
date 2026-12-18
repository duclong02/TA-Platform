// runMaintenance (T-041; ADR-0009 round 2/3, ADR-0010, contract 1.0.1; BE-030 AC5, BE-032 AC3,
// BE-002, BE-014, BE-044, INT-014.1). Hourly (Cloud Scheduler `maintenance-hourly`):
// - storage part, every run except none: delete incoming/ objects older than UPLOAD_EXPIRY_H (24 h),
//   so an abandoned upload is gone within 25 h (D-03). It never opens a database connection, so an
//   hourly run does not wake Neon (ADR-0009);
// - database part only in the daily window (MAINTENANCE_DB_HOUR, Asia/Ho_Chi_Minh) or scope=full:
//   stale PROCESSING items → FAILED/PARSER_ERROR, expired uploads → EXPIRED, purge expired sessions,
//   sign-in links and old rate-limit events, retry failed storage deletes, record the sizes.
// No Neon API, alert email, recipient cache or Cloud Monitoring call: those are the tahub-ops job.
// Idempotent: a second run finds nothing to do.
import { Inject, Injectable } from '@nestjs/common';
import { Clock } from '../clock/clock.js';
import { JsonLogger } from '../common/logging/json-logger.js';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/config.js';
import { DATABASE, type Database } from '../database/database.module.js';
import { sweepStuckItems } from '../parsing/parse-sweep.js';
import { INCOMING_PREFIX, ObjectStorage, isValidKey } from '../storage/object-storage.js';

export type MaintenanceScope = 'auto' | 'storage' | 'full';

export interface MaintenanceSummary {
  databasePartRan: boolean;
  incomingDeleted: number;
  staleParseItemsFailed?: number;
  sessionsPurged?: number;
  storageDeletesRetried?: number;
}

/** BE-002: rate limits look back one hour; older events are kept a day for diagnosis, then purged. */
const RATE_EVENT_KEEP_MS = 24 * 3_600_000;
const OUTBOX_MAX_ATTEMPTS = 20;

/** Hour of day in Asia/Ho_Chi_Minh (ADR-0009: the window is local time). */
export function hourInVietnam(at: Date): number {
  return Number(
    new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      hourCycle: 'h23',
      timeZone: 'Asia/Ho_Chi_Minh',
    }).format(at),
  );
}

@Injectable()
export class MaintenanceService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(ObjectStorage) private readonly storage: ObjectStorage,
    @Inject(JsonLogger) private readonly logger: JsonLogger,
  ) {}

  async run(scope: MaintenanceScope): Promise<MaintenanceSummary> {
    const now = this.clock.now();
    const { deleted, incomingBytes } = await this.sweepIncoming(now);
    const dbPart =
      scope === 'full' ||
      (scope === 'auto' && hourInVietnam(now) === this.config.maintenanceDbHour);
    const summary: MaintenanceSummary = { databasePartRan: dbPart, incomingDeleted: deleted };
    if (dbPart) Object.assign(summary, await this.databasePart(now, incomingBytes));
    this.logger.info('maintenance', { metric: 'maintenance', scope, ...summary });
    return summary;
  }

  /** Storage only: abandoned or rejected incoming objects older than the upload expiry. */
  private async sweepIncoming(now: Date): Promise<{ deleted: number; incomingBytes: number }> {
    const cutoff = now.getTime() - this.config.uploadExpiryH * 3_600_000;
    let deleted = 0;
    let incomingBytes = 0;
    for (const o of await this.storage.list(INCOMING_PREFIX)) {
      if (o.lastModified.getTime() < cutoff) {
        await this.storage.delete(o.key);
        deleted += 1;
      } else incomingBytes += o.size;
    }
    return { deleted, incomingBytes };
  }

  private async databasePart(now: Date, incomingBytes: number) {
    const staleParseItemsFailed = await sweepStuckItems(
      this.db,
      now,
      this.config.parseStuckTimeoutMs,
    );
    await this.db.upload.updateMany({
      where: { status: 'PENDING', expiresAt: { lt: now } },
      data: { status: 'EXPIRED' },
    });
    const sessions = await this.db.session.deleteMany({ where: { expiresAt: { lt: now } } });
    await this.db.signInLink.deleteMany({ where: { expiresAt: { lt: now } } });
    await this.db.rateLimitEvent.deleteMany({
      where: { createdAt: { lt: new Date(now.getTime() - RATE_EVENT_KEEP_MS) } },
    });

    let storageDeletesRetried = 0;
    const pending = await this.db.storageDeleteOutbox.findMany({
      where: { attempts: { lt: OUTBOX_MAX_ATTEMPTS } },
      orderBy: { id: 'asc' },
      take: 500,
    });
    for (const row of pending) {
      storageDeletesRetried += 1;
      try {
        if (isValidKey(row.storageKey)) await this.storage.delete(row.storageKey);
        await this.db.storageDeleteOutbox.delete({ where: { id: row.id } });
      } catch {
        await this.db.storageDeleteOutbox.update({
          where: { id: row.id },
          data: { attempts: { increment: 1 }, lastAttemptAt: now },
        });
      }
    }

    const size = await this.db.$queryRaw<{ db_bytes: bigint }[]>`
      SELECT pg_database_size(current_database()) AS db_bytes`;
    const db_bytes = size[0]?.db_bytes ?? 0n;
    // Originals plus their PDF renditions (decision #28).
    const files = await this.db.cvFile.aggregate({
      _sum: { sizeBytes: true, renditionSizeBytes: true },
    });
    await this.db.usageCounter.create({
      data: {
        measuredAt: now,
        dbBytes: db_bytes,
        storageBytes:
          BigInt(files._sum.sizeBytes ?? 0) +
          BigInt(files._sum.renditionSizeBytes ?? 0) +
          BigInt(incomingBytes),
        incomingBytes: BigInt(incomingBytes),
      },
    });
    return { staleParseItemsFailed, sessionsPurged: sessions.count, storageDeletesRetried };
  }
}
