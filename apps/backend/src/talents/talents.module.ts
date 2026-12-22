import { Module } from '@nestjs/common';
import { CvFilesController, CvFilesService } from '../files/cv-files.controller.js';
import { TalentsController } from './talents.controller.js';
import { DuplicateService } from './duplicates.service.js';
import { TalentsReadService } from './talents-read.service.js';
import { TalentsWriteService } from './talents-write.service.js';

/** T-024/T-025: talents (INT-004, INT-005) and the CV file link (T-039). */
@Module({
  controllers: [TalentsController, CvFilesController],
  providers: [TalentsReadService, TalentsWriteService, DuplicateService, CvFilesService],
  exports: [TalentsReadService, TalentsWriteService, DuplicateService],
})
export class TalentsModule {}
