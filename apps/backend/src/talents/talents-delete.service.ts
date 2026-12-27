// deleteTalent (T-049; BE-014 AC1, BR-002, BE-003, BE-040; INT-009.1..3). Admin only (x-roles).
// One transaction, in this order:
// 1. lock the talent row, then its CV file and parse item rows (an application or a repeated upload
//    cannot start to use a locked file), and read which objects go: nothing is written yet;
// 2. delete the objects in storage (INT-009.2), under one deadline;
// 3. delete the uploads and parse items linked to the talent, the talent (contacts, experiences,
//    educations, skills, certificates, consents, applications and history with its old/new values
//    cascade), and the CV files no other talent uses;
// 4. write the audit entry: action, talent ID, actor and time, nothing else.
// Storage comes before the first write because every write statement locks the one row of
// db_write_marker until commit, and every other business write in the app waits for that row
// (R1-04). The price: if the database fails after step 2, the talent survives without files.
// Any storage failure, a slow storage, a transaction timeout or a deadlock is 503 retryable (#41):
// the rows stay, a talent is never reported deleted while one of its files remains (TC-040), and
// deletes are idempotent, so the retry finishes the job. Keys are not queued in
// storage_delete_outbox here: the talent still exists after a rollback, and maintenance must not
// delete a living talent's files.
import { Inject, Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { AppError } from '../common/errors/app-error.js';
import { JsonLogger } from '../common/logging/json-logger.js';
import { DATABASE, type Database } from '../database/database.module.js';
import type { Prisma } from '../generated/prisma/client.js';
import { cvFileObjectKeys } from '../storage/storage-cleanup.js';
import { ObjectStorage, incomingKey, renditionKey } from '../storage/object-storage.js';

/**
 * Prisma: P2028 the transaction ran out of time (or could not start); P2034 it lost a deadlock or
 * a write conflict. https://www.prisma.io/docs/orm/reference/error-reference
 */
const TRY_AGAIN_CODES = new Set(['P2028', 'P2034']);

interface CvFileRow {
  id: string;
  sha256: string;
  storageKey: string;
  renditionKey: string | null;
}

/** What one deletion takes with it, read under row locks before anything is changed. */
interface Doomed {
  uploadIds: string[];
  itemIds: string[];
  fileIds: string[];
  keys: string[];
}

@Injectable()
export class TalentsDeleteService {
  /** All storage deletes of one talent together; well below the transaction's limit. */
  storageDeadlineMs = 20_000;
  /** The storage deletes run inside the transaction; Prisma's default limit is 5 s. */
  transactionTimeoutMs = 30_000;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(ObjectStorage) private readonly storage: ObjectStorage,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(JsonLogger) private readonly logger: JsonLogger,
  ) {}

  async delete(actorId: string, talentId: string): Promise<void> {
    let objects: number;
    try {
      objects = await this.db.$transaction(
        async (tx) => {
          const locked = await tx.$queryRaw<{ id: string }[]>`
            SELECT id FROM talents WHERE id = ${talentId}::uuid FOR UPDATE`;
          if (locked.length === 0) throw new AppError('NOT_FOUND');
          const doomed = await this.lockWhatGoes(tx, talentId);
          await this.deleteObjects(doomed.keys);
          await this.deleteRows(tx, talentId, doomed);
          await this.audit.record(
            {
              action: 'talent.delete',
              actorId,
              subjectType: 'talent',
              subjectId: talentId,
              idOnly: true,
            },
            tx,
          );
          return doomed.keys.length;
        },
        { timeout: this.transactionTimeoutMs },
      );
    } catch (e) {
      const code = (e as { code?: unknown }).code;
      if (typeof code !== 'string' || !TRY_AGAIN_CODES.has(code)) throw e;
      this.logger.warn('talent_delete_not_committed', {
        metric: 'talent_delete_not_committed',
        code,
      });
      throw new AppError('SERVICE_UNAVAILABLE', { retryable: true });
    }
    this.logger.info('talent_deleted', { metric: 'talent_deleted', objects });
  }

  /** Locks the rows that go with the talent and names their storage objects. Writes nothing. */
  private async lockWhatGoes(tx: Prisma.TransactionClient, talentId: string): Promise<Doomed> {
    const files = await this.filesOnlyThisTalentUses(tx, talentId);
    const fileIds = files.map((f) => f.id);
    // Locked too: a repeated upload of the same file cannot attach itself to an item on its way out.
    const items = await tx.$queryRaw<{ id: string; uploadId: string | null }[]>`
      SELECT id, upload_id AS "uploadId" FROM parse_items
       WHERE talent_id = ${talentId}::uuid OR cv_file_id = ANY(${fileIds}::uuid[])
         FOR UPDATE`;
    const itemIds = items.map((i) => i.id);
    // Uploads carry the original file names; a repeated upload of the same file points at the item.
    const uploads = await tx.upload.findMany({
      where: {
        OR: [
          { parseItemId: { in: itemIds } },
          { id: { in: items.flatMap((i) => (i.uploadId === null ? [] : [i.uploadId])) } },
        ],
      },
      select: { id: true, parts: { select: { index: true } } },
    });
    return {
      uploadIds: uploads.map((u) => u.id),
      itemIds,
      fileIds,
      // The rendition key is derived from the hash, so one that was stored but never recorded (a
      // parse that died half-way) goes too; deleting a missing object is a no-op.
      keys: [
        ...new Set([
          ...files.flatMap((f) => [...cvFileObjectKeys(f), renditionKey(f.sha256)]),
          ...uploads.flatMap((u) => u.parts.map((p) => incomingKey(u.id, p.index))),
        ]),
      ],
    };
  }

  private async deleteRows(
    tx: Prisma.TransactionClient,
    talentId: string,
    doomed: Doomed,
  ): Promise<void> {
    await tx.upload.deleteMany({ where: { id: { in: doomed.uploadIds } } });
    await tx.parseItem.deleteMany({ where: { id: { in: doomed.itemIds } } });
    await tx.talent.delete({ where: { id: talentId } });
    await tx.cvFile.deleteMany({ where: { id: { in: doomed.fileIds } } });
    // An older queued retry for one of these objects has nothing left to do.
    await tx.storageDeleteOutbox.deleteMany({ where: { storageKey: { in: doomed.keys } } });
  }

  /** The talent's CV files, locked, without those another talent also uses (contract). */
  private async filesOnlyThisTalentUses(
    tx: Prisma.TransactionClient,
    talentId: string,
  ): Promise<CvFileRow[]> {
    const files = await tx.$queryRaw<CvFileRow[]>`
      SELECT id, sha256, storage_key AS "storageKey", rendition_key AS "renditionKey"
        FROM cv_files
       WHERE id IN (SELECT cv_file_id FROM applications WHERE talent_id = ${talentId}::uuid
                    UNION
                    SELECT cv_file_id FROM parse_items WHERE talent_id = ${talentId}::uuid)
       ORDER BY id
         FOR UPDATE`;
    const where = {
      cvFileId: { in: files.map((f) => f.id) },
      talentId: { not: talentId },
    };
    const [applications, items] = [
      await tx.application.findMany({ where, select: { cvFileId: true } }),
      await tx.parseItem.findMany({ where, select: { cvFileId: true } }),
    ];
    const shared = new Set([...applications, ...items].map((r) => r.cvFileId));
    return files.filter((f) => !shared.has(f.id));
  }

  /** One at a time and stop at the first failure: the fewer files a surviving talent loses. */
  private async deleteObjects(keys: string[]): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('storage deadline')), this.storageDeadlineMs);
    });
    try {
      for (const key of keys) await Promise.race([this.storage.delete(key), deadline]);
    } catch {
      this.logger.warn('talent_delete_storage_failed', { metric: 'talent_delete_storage_failed' });
      throw new AppError('SERVICE_UNAVAILABLE', { retryable: true });
    } finally {
      clearTimeout(timer);
    }
  }
}
