// getCvFileLink (T-039; BE-030 AC2, BE-034 AC2, NFR-008; INT-007.3, INT-008.2): a short-lived
// presigned GET (SIGNED_GET_TTL_S, 5 min, inline), only for signed-in users (x-roles). The PDF
// rendition is served when one exists (decision #28: the parse job stores it for every DOC/DOCX it
// converts, so those preview inline; the original stays in storage, unchanged, for download). `previewable=false` when the file cannot be shown: the
// object is gone, or its parse found it unreadable; the URL is then still given while the object
// exists (download), and null when nothing can be served.
import { Controller, Inject, Injectable, Param } from '@nestjs/common';
import { Operation } from '../common/auth/operation.decorator.js';
import { AppError } from '../common/errors/app-error.js';
import { uuidParam } from '../common/validation.js';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/config.js';
import { DATABASE, type Database } from '../database/database.module.js';
import { ObjectStorage } from '../storage/object-storage.js';

@Injectable()
export class CvFilesService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(ObjectStorage) private readonly storage: ObjectStorage,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async link(cvFileId: string) {
    const f = await this.db.cvFile.findUnique({
      where: { id: cvFileId },
      include: {
        parseItems: { select: { reasons: true }, orderBy: { createdAt: 'desc' }, take: 1 },
      },
    });
    if (!f) throw new AppError('NOT_FOUND');
    const rendition = f.renditionKey !== null;
    const key = f.renditionKey ?? f.storageKey;
    const mimeType = rendition ? 'application/pdf' : f.mimeType;
    if ((await this.storage.head(key)) === null)
      return {
        url: null,
        expiresAt: null,
        rendition: rendition ? 'pdf' : 'original',
        mimeType,
        previewable: false,
      };
    const unreadable = f.parseItems[0]?.reasons.includes('FILE_UNREADABLE') ?? false;
    const g = this.storage.presignGet(key, {
      ttlS: this.config.signedGetTtlS,
      contentType: mimeType,
    });
    return {
      url: g.url,
      expiresAt: g.expiresAt.toISOString(),
      rendition: rendition ? 'pdf' : 'original',
      mimeType,
      // Browsers preview PDFs inline; DOC/DOCX without a rendition are downloaded instead.
      previewable: !unreadable && mimeType === 'application/pdf',
    };
  }
}

@Controller()
export class CvFilesController {
  constructor(@Inject(CvFilesService) private readonly files: CvFilesService) {}

  /** INT-007.3, INT-008.2, FE-011 AC1 CV link. [ADMIN, RECRUITER]. */
  @Operation('getCvFileLink')
  link(@Param('cvFileId') cvFileId: string) {
    return this.files.link(uuidParam('cvFileId', cvFileId));
  }
}
