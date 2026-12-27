// The 5-minute stuck rule (BE-032 AC3, ADR-0009, TC-067). Used by every parse-item read (T-039),
// by the worker for an item it refuses, and by the daily maintenance (T-041). Time comes from the
// injected Clock, never from the database's now(), so tests move it.
import { Inject, Injectable } from '@nestjs/common';
import { Clock } from '../clock/clock.js';
import { JsonLogger } from '../common/logging/json-logger.js';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/config.js';
import { DATABASE, type Database } from '../database/database.module.js';
import type { Prisma } from '../generated/prisma/client.js';

type Db = Database | Prisma.TransactionClient;

/**
 * Items PROCESSING for longer than the stuck timeout become FAILED / PARSER_ERROR. Nothing partial
 * exists to clean up: a draft is only written together with PARSED (one transaction). Each item is
 * logged as a failed parse, so that a worker that dies on every file still shows in the FAILED rate.
 */
export async function sweepStuckItems(
  db: Db,
  now: Date,
  stuckMs: number,
  logger: JsonLogger,
  parseItemId?: string,
): Promise<number> {
  const cutoff = new Date(now.getTime() - stuckMs);
  type Swept = { processing_started_at: Date };
  const swept = parseItemId
    ? await db.$queryRaw<Swept[]>`
        UPDATE parse_items
           SET status = 'FAILED', reasons = ARRAY['PARSER_ERROR'], draft = NULL, provenance = NULL,
               finished_at = ${now}, updated_at = ${now}, version = version + 1
         WHERE id = ${parseItemId}::uuid AND status = 'PROCESSING' AND processing_started_at < ${cutoff}
     RETURNING processing_started_at`
    : await db.$queryRaw<Swept[]>`
        UPDATE parse_items
           SET status = 'FAILED', reasons = ARRAY['PARSER_ERROR'], draft = NULL, provenance = NULL,
               finished_at = ${now}, updated_at = ${now}, version = version + 1
         WHERE status = 'PROCESSING' AND processing_started_at < ${cutoff}
     RETURNING processing_started_at`;
  for (const item of swept)
    logger.info('parse_job', {
      metric: 'parse_job',
      outcome: 'failed',
      reason: 'PARSER_ERROR',
      swept: true,
      sinceUploadMs: now.getTime() - item.processing_started_at.getTime(),
    });
  return swept.length;
}

@Injectable()
export class ParseItemSweep {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(JsonLogger) private readonly logger: JsonLogger,
  ) {}

  /** Read-time sweep: one item (getParseItem) or all (listParseItems, maintenance). */
  sweep(parseItemId?: string, db: Db = this.db): Promise<number> {
    return sweepStuckItems(
      db,
      this.clock.now(),
      this.config.parseStuckTimeoutMs,
      this.logger,
      parseItemId,
    );
  }
}
