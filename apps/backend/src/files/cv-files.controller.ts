// getCvFileLink before M1.3 (T-024): no CV file exists yet (applications.cv_file_id is always
// null until uploads arrive), so every id is 404 NOT_FOUND, as the contract allows. The upload
// milestone replaces this with the presigned GET link (ADR-0010).
import { Controller, Param } from '@nestjs/common';
import { Operation } from '../common/auth/operation.decorator.js';
import { AppError } from '../common/errors/app-error.js';
import { uuidParam } from '../common/validation.js';

@Controller()
export class CvFilesController {
  /** INT-007.3, INT-008.2, FE-011 AC1 CV link. [ADMIN, RECRUITER]. */
  @Operation('getCvFileLink')
  link(@Param('cvFileId') cvFileId: string): never {
    uuidParam('cvFileId', cvFileId);
    throw new AppError('NOT_FOUND');
  }
}
