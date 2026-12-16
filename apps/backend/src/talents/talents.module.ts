import { Module } from '@nestjs/common';
import { CvFilesController } from '../files/cv-files.controller.js';
import { TalentsController } from './talents.controller.js';
import { DuplicateService } from './duplicates.service.js';
import { TalentsReadService } from './talents-read.service.js';
import { TalentsWriteService } from './talents-write.service.js';

/** T-024/T-025: talents (INT-004, INT-005) and, until M1.3, the CV-link stub. */
@Module({
  controllers: [TalentsController, CvFilesController],
  providers: [TalentsReadService, TalentsWriteService, DuplicateService],
  exports: [TalentsReadService, DuplicateService],
})
export class TalentsModule {}
