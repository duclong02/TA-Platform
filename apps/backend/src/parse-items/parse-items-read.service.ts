// getParseItem / listParseItems (T-039; BE-032, BE-034 AC1, BE-035 matches at read, FE-021 AC4;
// INT-006.6, INT-007.1/.2, INT-008.1). Every read runs the 5-minute sweep first (ADR-0009,
// TC-067), so no response ever shows an item stuck in PROCESSING. Possible duplicates are computed
// at read time against the current talents with the DuplicateService keys (BE-035 AC3). A draft is
// returned only for PARSED items; it is never talent data (TC-076).
import { Inject, Injectable } from '@nestjs/common';
import type { components } from '@tahub/contracts';
import type { FailedReasonCode } from '../common/contract.generated.js';
import { AppError } from '../common/errors/app-error.js';
import { FAILED_REASON_MESSAGES } from '../common/i18n/messages.js';
import { DATABASE, type Database } from '../database/database.module.js';
import type { ParseStatus, Prisma } from '../generated/prisma/client.js';
import type { TalentDraft } from '../parsing/cv-parser.js';
import { draftContactKeys } from '../parsing/draft-keys.js';
import { ParseItemSweep } from '../parsing/parse-sweep.js';
import { DuplicateService, type DuplicateMatchDto } from '../talents/duplicates.service.js';

type ParseItemDto = components['schemas']['ParseItem'];
type ParseItemSummaryDto = components['schemas']['ParseItemSummary'];

const USER = { select: { id: true, displayName: true } } as const;
/** uploaded_by is SET NULL only if a user row were ever removed (users are never deleted, BE-001). */
const NOBODY = { id: '00000000-0000-0000-0000-000000000000', displayName: '' };

export function reasonsOf(codes: readonly string[]): ParseItemDto['reasons'] {
  return codes.map((code) => {
    const m = FAILED_REASON_MESSAGES[code as FailedReasonCode];
    return { code: code as FailedReasonCode, message_vi: m.vi, message_en: m.en };
  });
}

@Injectable()
export class ParseItemsReadService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(ParseItemSweep) private readonly sweep: ParseItemSweep,
    @Inject(DuplicateService) private readonly duplicates: DuplicateService,
  ) {}

  private async matchesFor(draft: unknown): Promise<DuplicateMatchDto[]> {
    const keys = draftContactKeys(draft as TalentDraft);
    if (keys.length === 0) return [];
    return this.db.$transaction((tx) => this.duplicates.findMatches(tx, keys));
  }

  async get(id: string): Promise<ParseItemDto> {
    await this.sweep.sweep(id);
    const p = await this.db.parseItem.findUnique({
      where: { id },
      include: { cvFile: true, uploadedBy: USER, resolvedBy: USER },
    });
    if (!p) throw new AppError('NOT_FOUND');
    const parsed = p.status === 'PARSED';
    return {
      id: p.id,
      status: p.status,
      version: p.version,
      cvFile: {
        id: p.cvFile.id,
        originalFileName: p.cvFile.originalFileName,
        mimeType: p.cvFile.mimeType,
        sizeBytes: p.cvFile.sizeBytes,
        pages: p.cvFile.pages,
        hasTextLayer: p.cvFile.hasTextLayer,
      },
      totalPages: p.totalPages,
      pagesRead: p.pagesRead,
      reasons: reasonsOf(p.reasons),
      draft: parsed ? ((p.draft as TalentDraft | null) ?? null) : null,
      consentDefault: { source: p.consentSource },
      possibleDuplicates: parsed ? await this.matchesFor(p.draft) : [],
      uploadedBy: p.uploadedBy ?? NOBODY,
      createdAt: p.createdAt.toISOString(),
      finishedAt: p.finishedAt?.toISOString() ?? null,
      resolvedBy: p.resolvedBy ?? null,
      resolvedAt: p.resolvedAt?.toISOString() ?? null,
      talentId: p.talentId,
    };
  }

  async list(status: ParseStatus, page: number, pageSize: number) {
    await this.sweep.sweep();
    const where: Prisma.ParseItemWhereInput = { status };
    const [total, rows] = await Promise.all([
      this.db.parseItem.count({ where }),
      this.db.parseItem.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { uploadedBy: USER },
      }),
    ]);
    const items: ParseItemSummaryDto[] = [];
    for (const p of rows) {
      const draft = p.status === 'PARSED' ? (p.draft as TalentDraft | null) : null;
      items.push({
        id: p.id,
        status: p.status,
        draftFullName: draft?.fullName ?? null,
        reasons: reasonsOf(p.reasons),
        hasPossibleDuplicates: draft ? (await this.matchesFor(draft)).length > 0 : false,
        pagesRead: p.pagesRead,
        totalPages: p.totalPages,
        uploadedBy: p.uploadedBy ?? NOBODY,
        createdAt: p.createdAt.toISOString(),
        version: p.version,
      });
    }
    return { page, pageSize, total, items };
  }
}
