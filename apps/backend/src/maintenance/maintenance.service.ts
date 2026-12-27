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
import { ictDate } from '../clock/time-rules.js';
import { JsonLogger } from '../common/logging/json-logger.js';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/config.js';
import { DATABASE, type Database } from '../database/database.module.js';
import { sweepStuckItems } from '../parsing/parse-sweep.js';
import { INCOMING_PREFIX, ObjectStorage, isValidKey } from '../storage/object-storage.js';
import { UsageSizes } from '../usage/usage-sizes.js';

export type MaintenanceScope = 'auto' | 'storage' | 'full';

export interface MaintenanceSummary {
  databasePartRan: boolean;
  incomingDeleted: number;
  staleParseItemsFailed?: number;
  sessionsPurged?: number;
  storageDeletesRetried?: number;
}

const CV_PREFIX = 'cv/';
const DAY_MS = 24 * 3_600_000;
/** Decision #48: a drift counts above the larger of these two, the share being of the recorded bytes. */
const DRIFT_FLOOR_BYTES = 1024 ** 2;
const DRIFT_SHARE = 0.005;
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
    @Inject(UsageSizes) private readonly sizes: UsageSizes,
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

  /**
   * The daily cross-check of the CV bucket against our records (T-051): a metric only, so a failed
   * listing does not fail the run (null = not measured). The worker has no access to the backups
   * bucket (ADR-0012).
   */
  private async storageDrift(recordedBytes: number): Promise<number | null> {
    try {
      const listed = await this.storage.list(CV_PREFIX);
      const listedBytes = listed.reduce((sum, o) => sum + o.size, 0);
      this.logger.info('storage_drift', {
        metric: 'storage_drift',
        listedBytes,
        recordedBytes,
        driftBytes: listedBytes - recordedBytes,
      });
      return listedBytes - recordedBytes;
    } catch {
      this.logger.warn('storage_drift_unknown', { metric: 'storage_drift_unknown' });
      return null;
    }
  }

  /**
   * R1-05: a drift of one day can be an upload or a delete in progress; one that was there on the
   * previous calendar day (Asia/Ho_Chi_Minh) too is what the alert policy counts. Kept in
   * usage_counters, because a Monitoring condition cannot look back further than 25 hours. Small
   * leftovers of interrupted work are tolerated (#48); both days are held against today's limit.
   */
  private async reportPersistingDrift(
    driftBytes: number | null,
    recordedBytes: number,
  ): Promise<void> {
    const limit = Math.max(DRIFT_FLOOR_BYTES, recordedBytes * DRIFT_SHARE);
    if (driftBytes === null || Math.abs(driftBytes) <= limit) return;
    const today = Date.parse(`${ictDate(this.clock)}T00:00:00+07:00`);
    const yesterday = await this.db.usageCounter.findFirst({
      where: { measuredAt: { gte: new Date(today - DAY_MS), lt: new Date(today) } },
      orderBy: [{ measuredAt: 'desc' }, { id: 'desc' }],
      select: { storageDriftBytes: true },
    });
    const before = yesterday?.storageDriftBytes;
    if (before === undefined || before === null || Math.abs(Number(before)) <= limit) return;
    this.logger.warn('storage_drift_persisting', {
      metric: 'storage_drift_persisting',
      driftBytes,
    });
  }

  private async databasePart(now: Date, incomingBytes: number) {
    const staleParseItemsFailed = await sweepStuckItems(
      this.db,
      now,
      this.config.parseStuckTimeoutMs,
      this.logger,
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

    const cvFilesBytes = await this.sizes.cvFilesBytes();
    const driftBytes = await this.storageDrift(cvFilesBytes);
    await this.db.usageCounter.create({
      data: {
        measuredAt: now,
        dbBytes: BigInt(await this.sizes.databaseBytes()),
        storageBytes: BigInt(cvFilesBytes + incomingBytes + (await this.sizes.backupsBytes())),
        incomingBytes: BigInt(incomingBytes),
        storageDriftBytes: driftBytes === null ? null : BigInt(driftBytes),
      },
    });
    await this.reportPersistingDrift(driftBytes, cvFilesBytes);
    return { staleParseItemsFailed, sessionsPurged: sessions.count, storageDeletesRetried };
  }
}
