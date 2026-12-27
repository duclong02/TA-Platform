// runParseJob (T-035, ADR-0009 steps 1-3, BE-042, BE-032 AC3, INT-006.5). One delivery:
// 1. claim the item (attempt + 1) only while it is PROCESSING and younger than the stuck timeout;
//    otherwise nothing to do (already finished, or swept) → 2xx, so a late retry never resurrects it;
// 2. read the CV file and run CvParser within the page-aware budget;
// 3. write the result (PARSED + draft, or FAILED + reasons, with total_pages/pages_read) in ONE
//    transaction that also flips the status, guarded by the same claim condition, so a late result
//    (the item was swept meanwhile) is ignored and nothing partial is ever stored.
// Decision #28: the PDF a DOC/DOCX was converted to is stored at cv/<sha256>.rendition.pdf before
// step 3 and recorded on the CV file in the same transaction (getCvFileLink then previews it); when
// the result is dropped the orphan rendition is deleted (or queued in storage_delete_outbox).
// Failures: FileUnreadableError (limit hit, bomb, corrupt, OCR quality) → FAILED/FILE_UNREADABLE at
// once, no retry (Q-056); FileTooLongError → FAILED/FILE_TOO_LONG; anything else → retry (5xx),
// and on the third attempt FAILED/PARSER_ERROR.
import { Inject, Injectable, Optional, type OnModuleInit } from '@nestjs/common';
import { Clock } from '../clock/clock.js';
import { JsonLogger } from '../common/logging/json-logger.js';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/config.js';
import { DATABASE, type Database } from '../database/database.module.js';
import { Prisma } from '../generated/prisma/client.js';
import { InProcessQueue } from '../queue/in-process-queue.js';
import { MAX_ATTEMPTS, TaskQueue, type Delivery } from '../queue/task-queue.js';
import { ObjectStorage, renditionKey } from '../storage/object-storage.js';
import { deleteOrQueue } from '../storage/storage-cleanup.js';
import {
  CvParser,
  FileTooLongError,
  FileUnreadableError,
  type ParseContext,
  type ParseResult,
} from './cv-parser.js';
import { sweepStuckItems } from './parse-sweep.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What one delivery did (the controller maps it to 200 or 500; logged as the parse_job metric). */
export type JobOutcome =
  | 'parsed'
  | 'failed'
  | 'retry'
  | 'not_processing' // finished, swept or unknown: nothing to do
  | 'late_result_ignored';

@Injectable()
export class ParseJobService implements OnModuleInit {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(ObjectStorage) private readonly storage: ObjectStorage,
    @Inject(CvParser) private readonly parser: CvParser,
    @Inject(JsonLogger) private readonly logger: JsonLogger,
    @Optional() @Inject(TaskQueue) private readonly queue?: TaskQueue,
  ) {}

  /** QUEUE_ADAPTER=memory: this process is its own worker. */
  onModuleInit(): void {
    if (this.queue instanceof InProcessQueue)
      this.queue.setHandler(async (id, retryCount) =>
        this.delivery(await this.run(id, retryCount)),
      );
  }

  delivery(o: JobOutcome): Delivery {
    return o === 'retry' ? 'retry' : 'done';
  }

  private freshSince(): Date {
    return new Date(this.clock.nowMs() - this.config.parseStuckTimeoutMs);
  }

  /**
   * @param retryCount X-CloudTasks-TaskRetryCount (informational, ADR-0009); the attempt counter
   * in the database is authoritative, so a redelivered task is counted too.
   */
  async run(parseItemId: string, retryCount = 0): Promise<JobOutcome> {
    const t0 = this.clock.nowMs();
    if (!UUID.test(parseItemId)) return this.done('not_processing', t0, {});
    const startedAt = this.clock.now();
    const claimed = await this.db.$queryRaw<
      { attempt: number; cv_file_id: string; processing_started_at: Date }[]
    >`
      UPDATE parse_items SET attempt = attempt + 1, updated_at = ${startedAt}
       WHERE id = ${parseItemId}::uuid AND status = 'PROCESSING'
         AND processing_started_at >= ${this.freshSince()}
      RETURNING attempt, cv_file_id, processing_started_at`;
    const claim = claimed[0];
    if (claim === undefined) {
      // Stale (older than the stuck timeout): apply the stuck rule now so it is FAILED, not stuck.
      await sweepStuckItems(
        this.db,
        startedAt,
        this.config.parseStuckTimeoutMs,
        this.logger,
        parseItemId,
      );
      return this.done('not_processing', t0, {});
    }
    const final = claim.attempt >= MAX_ATTEMPTS || retryCount >= MAX_ATTEMPTS - 1;

    let result: ParseResult;
    let sha256: string | undefined;
    try {
      const file = await this.db.cvFile.findUniqueOrThrow({
        where: { id: claim.cv_file_id },
        select: { storageKey: true, mimeType: true, sha256: true },
      });
      sha256 = file.sha256;
      const bytes = await this.storage.get(file.storageKey);
      const ctx: ParseContext = {
        clock: this.clock,
        startedAt,
        budget: {
          baseMs: this.config.parseBudgetBaseMs,
          perPageMs: this.config.parseBudgetPerPageMs,
          maxMs: this.config.parseBudgetMaxMs,
        },
        maxPages: this.config.pdfMaxPages,
        pageMaxMegapixels: this.config.pageMaxMegapixels,
      };
      result = await this.parser.parse({ bytes, mimeType: file.mimeType }, ctx);
    } catch (e) {
      if (e instanceof FileUnreadableError) {
        result = {
          status: 'FAILED',
          reasons: ['FILE_UNREADABLE'],
          totalPages: e.totalPages,
          pagesRead: e.totalPages === null ? null : 0,
        };
        this.logger.info('parse_file_unreadable', {
          metric: 'parse_file_unreadable',
          cause: e.reason,
        });
      } else if (e instanceof FileTooLongError) {
        result = {
          status: 'FAILED',
          reasons: ['FILE_TOO_LONG'],
          totalPages: e.totalPages,
          pagesRead: 0,
        };
      } else {
        // Error class only: an exception message could quote CV content.
        this.logger.warn('parse_job_error', {
          metric: 'parse_job_error',
          error: e instanceof Error ? e.name : 'unknown',
          attempt: claim.attempt,
          final,
        });
        if (!final) return this.done('retry', t0, { attempt: claim.attempt });
        result = { status: 'FAILED', reasons: ['PARSER_ERROR'], totalPages: null, pagesRead: null };
      }
    }
    const rendition =
      result.rendition && sha256 !== undefined
        ? await this.storeRendition(sha256, result.rendition)
        : null;
    let written: boolean;
    try {
      written = await this.write(parseItemId, claim.cv_file_id, result, rendition);
    } catch (e) {
      if (rendition) await this.dropOrphanRendition(claim.cv_file_id, rendition.key);
      throw e;
    }
    if (!written && rendition) await this.dropOrphanRendition(claim.cv_file_id, rendition.key);
    return this.done(
      written ? (result.status === 'PARSED' ? 'parsed' : 'failed') : 'late_result_ignored',
      t0,
      {
        attempt: claim.attempt,
        ...(written
          ? { sinceUploadMs: this.clock.nowMs() - claim.processing_started_at.getTime() }
          : {}),
        reasons: result.status === 'FAILED' ? result.reasons : [],
        totalPages: result.totalPages,
        pagesRead: result.pagesRead,
      },
    );
  }

  /**
   * Decision #28: stores the PDF rendition. A storage failure only costs the preview (the original
   * stays downloadable), so the parse result is written without it rather than retried.
   */
  private async storeRendition(
    sha256: string,
    pdf: Buffer,
  ): Promise<{ key: string; size: number } | null> {
    const key = renditionKey(sha256);
    try {
      await this.storage.put(key, pdf, 'application/pdf');
      return { key, size: pdf.length };
    } catch (e) {
      this.logger.warn('rendition_store_failed', {
        metric: 'rendition_store_failed',
        error: e instanceof Error ? e.name : 'unknown',
      });
      return null;
    }
  }

  /** The result was not written: delete the rendition unless the CV file already records it. */
  private async dropOrphanRendition(cvFileId: string, key: string): Promise<void> {
    const f = await this.db.cvFile.findUnique({
      where: { id: cvFileId },
      select: { renditionKey: true },
    });
    if (f?.renditionKey === key) return;
    await deleteOrQueue(this.db, this.storage, [key]);
  }

  /** One transaction: status + draft/reasons + page counts (+ the file's page facts, rendition). */
  private async write(
    parseItemId: string,
    cvFileId: string,
    r: ParseResult,
    rendition: { key: string; size: number } | null,
  ): Promise<boolean> {
    return this.db.$transaction(
      async (tx) => {
        const now = this.clock.now();
        const draft = r.status === 'PARSED' ? JSON.stringify(r.draft) : null;
        const provenance = r.status === 'PARSED' ? JSON.stringify(r.provenance) : null;
        const reasons = r.status === 'FAILED' ? r.reasons : [];
        const n = await tx.$executeRaw`
        UPDATE parse_items
           SET status = ${r.status}::parse_status, reasons = ${reasons}::text[],
               draft = ${draft}::jsonb, provenance = ${provenance}::jsonb,
               total_pages = ${r.totalPages}, pages_read = ${r.pagesRead},
               finished_at = ${now}, updated_at = ${now}, version = version + 1
         WHERE id = ${parseItemId}::uuid AND status = 'PROCESSING'
           AND processing_started_at >= ${this.freshSince()}`;
        if (n === 0) {
          // Swept (or finished by another delivery) meanwhile: the late result is dropped.
          await sweepStuckItems(tx, now, this.config.parseStuckTimeoutMs, this.logger, parseItemId);
          return false;
        }
        if (r.totalPages !== null || r.hasTextLayer !== undefined || rendition)
          await tx.cvFile.update({
            where: { id: cvFileId },
            data: {
              ...(r.totalPages !== null ? { pages: r.totalPages } : {}),
              ...(r.hasTextLayer !== undefined ? { hasTextLayer: r.hasTextLayer } : {}),
              ...(rendition
                ? { renditionKey: rendition.key, renditionSizeBytes: rendition.size }
                : {}),
            },
          });
        return true;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
  }

  private done(
    outcome: JobOutcome,
    t0: number,
    fields: {
      attempt?: number;
      /** Upload completion → result (NFR-006); only on a result that was written. */
      sinceUploadMs?: number;
      reasons?: string[];
      totalPages?: number | null;
      pagesRead?: number | null;
    },
  ): JobOutcome {
    // Metric: counts and codes only, never content (NFR-005). The log-based metrics read `msg`,
    // `outcome`, `reason`, `attempt`, `sinceUploadMs` and `pagesRead` (infra/gcp/monitoring/).
    const reason = fields.reasons?.[0];
    this.logger.info('parse_job', {
      metric: 'parse_job',
      outcome,
      ...(reason === undefined ? {} : { reason }),
      durationMs: this.clock.nowMs() - t0,
      ...fields,
    });
    return outcome;
  }
}
