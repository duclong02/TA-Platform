// createCvUpload / completeCvUpload (T-034; ADR-0010, Q-050, contract 1.0.1; BE-030, BE-043,
// BR-006, BR-012, BR-014, NFR-006, INT-006.2/.2x/.4/.4r/.4s).
// create: declared type (or the extension when the browser sends "") and declared size are checked
// with the specific codes (UPLOAD_TYPE_NOT_ALLOWED, UPLOAD_TOO_LARGE, TOO_MANY_PAGES; decision #27:
// the server checks the 10 MiB itself even though the browser blocks it too); one upload row, one
// presigned PUT per file to incoming/<uploadId>/<index> (10 min, signed type and length).
// complete, in order: expiry → every part present → stored size → magic bytes → images combined
// in the isolated step (T-069) → SHA-256 → duplicate (200, existing item, parts deleted) or new
// CV file + PROCESSING parse item in one transaction (202), then enqueue (failure →
// FAILED/PARSER_ERROR at once, ADR-0009). Rejections delete the parts; 503 BUSY keeps them.
// Idempotent: a completed upload answers its first result again.
import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { Clock } from '../clock/clock.js';
import { AppError } from '../common/errors/app-error.js';
import { JsonLogger } from '../common/logging/json-logger.js';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/config.js';
import { DATABASE, type Database } from '../database/database.module.js';
import type { ConsentSource, UploadKind } from '../generated/prisma/client.js';
import { TaskQueue } from '../queue/task-queue.js';
import {
  MAX_UPLOAD_BYTES,
  ObjectStorage,
  cvKey,
  incomingKey,
  type CvExtension,
} from '../storage/object-storage.js';
import { CombineService, MAX_PHOTOS } from './combine/combine.service.js';
import { IMAGE_TYPES, MIME_OF, detectType, type DetectedType } from './file-type.js';

/** contract AllowedMimeType */
export const ALLOWED_MIME = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'image/jpeg',
  'image/png',
  'image/heic',
  'image/heif',
]);
const IMAGE_MIME = new Set(['image/jpeg', 'image/png', 'image/heic', 'image/heif']);
/** ADR-0010 round 2: an empty File.type is resolved from the extension; magic bytes decide later. */
const BY_EXTENSION: Readonly<Record<string, string>> = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  heic: 'image/heic',
  heif: 'image/heif',
};

export interface CreateUploadInput {
  kind: UploadKind;
  files: { fileName: string; mimeType: string; sizeBytes: number }[];
  consentSource: ConsentSource;
}

export type CompleteResult = {
  status: 200 | 202;
  body: {
    outcome: 'PROCESSING' | 'DUPLICATE_FILE';
    parseItemId: string;
    cvFileId: string;
    existingTalentId?: string | null;
    existingStatus?: string;
  };
};

const isUniqueViolation = (e: unknown): boolean =>
  (e as { code?: string }).code === 'P2002' ||
  JSON.stringify((e as { meta?: unknown }).meta ?? {}).includes('"23505"');

export function resolveMime(fileName: string, declared: string): string | null {
  const m = declared.trim().toLowerCase();
  if (m !== '') return ALLOWED_MIME.has(m) ? m : null;
  const ext = /\.([a-z0-9]{1,5})$/i.exec(fileName)?.[1]?.toLowerCase();
  return ext ? (BY_EXTENSION[ext] ?? null) : null;
}

@Injectable()
export class UploadsService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(ObjectStorage) private readonly storage: ObjectStorage,
    @Inject(TaskQueue) private readonly queue: TaskQueue,
    @Inject(CombineService) private readonly combiner: CombineService,
    @Inject(JsonLogger) private readonly logger: JsonLogger,
  ) {}

  async create(userId: string, input: CreateUploadInput) {
    const mimes = input.files.map((f) => resolveMime(f.fileName, f.mimeType));
    if (mimes.some((m) => m === null)) throw new AppError('UPLOAD_TYPE_NOT_ALLOWED');
    if (input.kind === 'photos' && mimes.some((m) => !IMAGE_MIME.has(m as string)))
      throw new AppError('UPLOAD_TYPE_NOT_ALLOWED');
    if (input.files.some((f) => f.sizeBytes > MAX_UPLOAD_BYTES))
      throw new AppError('UPLOAD_TOO_LARGE');
    if (input.kind === 'document' ? input.files.length !== 1 : input.files.length > MAX_PHOTOS)
      throw new AppError('TOO_MANY_PAGES');

    const now = this.clock.now();
    const expiresAt = new Date(now.getTime() + this.config.uploadExpiryH * 3_600_000);
    const upload = await this.db.upload.create({
      data: {
        kind: input.kind,
        consentSource: input.consentSource,
        createdById: userId,
        createdAt: now,
        expiresAt,
        parts: {
          create: input.files.map((f, index) => ({
            index,
            fileName: f.fileName,
            mimeType: mimes[index] as string,
            sizeBytes: f.sizeBytes,
          })),
        },
      },
      select: { id: true },
    });
    const targets = input.files.map((f, index) => {
      const t = this.storage.presignPut(incomingKey(upload.id, index), {
        contentType: mimes[index] as string,
        contentLength: f.sizeBytes,
        ttlS: this.config.signedPutTtlS,
      });
      return {
        index,
        method: 'PUT' as const,
        url: t.url,
        headers: t.headers,
        expiresAt: t.expiresAt.toISOString(),
      };
    });
    this.logger.info('upload_created', {
      metric: 'upload_created',
      kind: input.kind,
      files: input.files.length,
    });
    return { uploadId: upload.id, targets, expiresAt: expiresAt.toISOString() };
  }

  private async deleteParts(uploadId: string, count: number): Promise<void> {
    for (let i = 0; i < count; i++)
      await this.storage.delete(incomingKey(uploadId, i)).catch(() => undefined);
  }

  private async reject(uploadId: string, count: number, err: AppError): Promise<never> {
    await this.deleteParts(uploadId, count);
    await this.db.upload.updateMany({
      where: { id: uploadId, status: 'PENDING' },
      data: { status: 'REJECTED' },
    });
    this.logger.info('upload_rejected', { metric: 'upload_rejected', code: err.code });
    throw err;
  }

  /** The answer for an upload that already has its parse item (idempotency and duplicates). */
  private async resultFor(uploadId: string, parseItemId: string): Promise<CompleteResult> {
    const item = await this.db.parseItem.findUniqueOrThrow({
      where: { id: parseItemId },
      select: { id: true, cvFileId: true, uploadId: true, status: true, talentId: true },
    });
    if (item.uploadId === uploadId)
      return {
        status: 202,
        body: { outcome: 'PROCESSING', parseItemId: item.id, cvFileId: item.cvFileId },
      };
    return {
      status: 200,
      body: {
        outcome: 'DUPLICATE_FILE',
        parseItemId: item.id,
        cvFileId: item.cvFileId,
        existingTalentId: item.talentId,
        existingStatus: item.status,
      },
    };
  }

  private async duplicateOf(sha256: string): Promise<{ id: string } | null> {
    const file = await this.db.cvFile.findUnique({ where: { sha256 }, select: { id: true } });
    if (!file) return null;
    // The newest item of that file (one item per SHA-256 for uploads; BE-030 AC1).
    return this.db.parseItem.findFirst({
      where: { cvFileId: file.id },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });
  }

  async complete(userId: string, uploadId: string): Promise<CompleteResult> {
    const upload = await this.db.upload.findFirst({
      where: { id: uploadId, createdById: userId },
      include: { parts: { orderBy: { index: 'asc' } } },
    });
    if (!upload) throw new AppError('NOT_FOUND');
    const n = upload.parts.length;
    if (upload.status === 'COMPLETED' && upload.parseItemId)
      return this.resultFor(upload.id, upload.parseItemId);
    if (upload.status === 'EXPIRED') throw new AppError('UPLOAD_EXPIRED');
    if (upload.status === 'REJECTED') throw new AppError('UPLOAD_INCOMPLETE');
    if (this.clock.nowMs() > upload.expiresAt.getTime()) {
      await this.deleteParts(upload.id, n);
      await this.db.upload.updateMany({
        where: { id: upload.id, status: 'PENDING' },
        data: { status: 'EXPIRED' },
      });
      throw new AppError('UPLOAD_EXPIRED');
    }

    // 1. every part stored, none over 10 MiB (authoritative check, ADR-0010)
    const heads = await Promise.all(
      upload.parts.map((p) => this.storage.head(incomingKey(upload.id, p.index))),
    );
    if (heads.some((h) => h === null)) throw new AppError('UPLOAD_INCOMPLETE');
    if (heads.some((h) => (h?.size ?? 0) > MAX_UPLOAD_BYTES))
      await this.reject(upload.id, n, new AppError('UPLOAD_TOO_LARGE'));

    // 2. the real type of each part
    const bytes = await Promise.all(
      upload.parts.map((p) => this.storage.get(incomingKey(upload.id, p.index))),
    );
    const types = bytes.map((b) => detectType(b.subarray(0, 64), b));
    const allowed = (t: DetectedType | null) =>
      t !== null && (upload.kind === 'document' || IMAGE_TYPES.has(t));
    if (!types.every(allowed))
      await this.reject(upload.id, n, new AppError('UPLOAD_TYPE_NOT_ALLOWED'));

    // 3. the CV file's bytes: a document as stored, images combined into one PDF (Q-050)
    let file: Buffer;
    let ext: CvExtension;
    let mimeType: string;
    let pages: number | null = null;
    const first = types[0] as DetectedType;
    if (IMAGE_TYPES.has(first)) {
      try {
        const out = await this.combiner.combine(
          bytes.map((b, i) => ({
            bytes: b,
            ext: types[i] === 'jpeg' ? 'jpg' : (types[i] as 'png' | 'heic'),
          })),
        );
        file = out.pdf;
        pages = out.pages;
      } catch (e) {
        if (e instanceof AppError && e.code !== 'SERVICE_UNAVAILABLE')
          await this.reject(upload.id, n, e);
        throw e; // 503 BUSY: parts kept until the 24 h expiry
      }
      ext = 'pdf';
      mimeType = 'application/pdf';
    } else {
      file = bytes[0] as Buffer;
      ext = first as 'pdf' | 'doc' | 'docx';
      mimeType = MIME_OF[first];
    }
    const sha256 = createHash('sha256').update(file).digest('hex');

    // 4. duplicate: point to the existing item, keep nothing new
    const existing = await this.duplicateOf(sha256);
    if (existing) return this.finishDuplicate(upload.id, n, existing.id);

    // 5. new CV file + parse item in one transaction, then enqueue
    const key = cvKey(sha256, ext);
    if (ext === 'pdf' && pages !== null) await this.storage.put(key, file, mimeType);
    else await this.storage.copy(incomingKey(upload.id, 0), key);
    const now = this.clock.now();
    let created: { itemId: string; cvFileId: string; generation: number };
    try {
      created = await this.db.$transaction(async (tx) => {
        const cv = await tx.cvFile.create({
          data: {
            sha256,
            storageKey: key,
            mimeType,
            originalFileName:
              upload.kind === 'document' ? (upload.parts[0]?.fileName ?? null) : null,
            sizeBytes: file.length,
            pages,
            createdById: userId,
            createdAt: now,
          },
          select: { id: true },
        });
        const item = await tx.parseItem.create({
          data: {
            cvFileId: cv.id,
            uploadId: upload.id,
            consentSource: upload.consentSource,
            processingStartedAt: now,
            uploadedById: userId,
            createdAt: now,
            updatedAt: now,
          },
          select: { id: true, attemptGeneration: true },
        });
        const done = await tx.upload.updateMany({
          where: { id: upload.id, status: 'PENDING' },
          data: { status: 'COMPLETED', completedAt: now, parseItemId: item.id },
        });
        if (done.count === 0) throw new Error('upload completed concurrently');
        return { itemId: item.id, cvFileId: cv.id, generation: item.attemptGeneration };
      });
    } catch (e) {
      // The same bytes completed concurrently (unique SHA-256), or this upload did: answer that.
      const again = await this.db.upload.findUnique({
        where: { id: upload.id },
        select: { parseItemId: true },
      });
      if (again?.parseItemId) return this.resultFor(upload.id, again.parseItemId);
      const dup = isUniqueViolation(e) ? await this.duplicateOf(sha256) : null;
      if (dup) return this.finishDuplicate(upload.id, n, dup.id);
      throw e;
    }
    await this.deleteParts(upload.id, n);
    try {
      await this.queue.enqueueParse({
        parseItemId: created.itemId,
        generation: created.generation,
      });
    } catch {
      // ADR-0009: no orphan PROCESSING item.
      await this.db.parseItem.updateMany({
        where: { id: created.itemId, status: 'PROCESSING' },
        data: {
          status: 'FAILED',
          reasons: ['PARSER_ERROR'],
          finishedAt: this.clock.now(),
          version: { increment: 1 },
        },
      });
      this.logger.warn('parse_enqueue_failed', { metric: 'parse_enqueue_failed' });
    }
    this.logger.info('upload_completed', { metric: 'upload_completed', kind: upload.kind, pages });
    return {
      status: 202,
      body: { outcome: 'PROCESSING', parseItemId: created.itemId, cvFileId: created.cvFileId },
    };
  }

  private async finishDuplicate(
    uploadId: string,
    n: number,
    parseItemId: string,
  ): Promise<CompleteResult> {
    await this.deleteParts(uploadId, n);
    await this.db.upload.updateMany({
      where: { id: uploadId, status: 'PENDING' },
      data: { status: 'COMPLETED', completedAt: this.clock.now(), parseItemId },
    });
    const u = await this.db.upload.findUniqueOrThrow({
      where: { id: uploadId },
      select: { parseItemId: true },
    });
    this.logger.info('upload_duplicate', { metric: 'upload_duplicate' });
    return this.resultFor(uploadId, u.parseItemId ?? parseItemId);
  }
}
