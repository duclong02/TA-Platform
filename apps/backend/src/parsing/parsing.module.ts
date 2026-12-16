// T-035/T-038: parse jobs. The worker role serves runParseJob; with QUEUE_ADAPTER=memory (local/CI)
// the api runs the same ParseJobService in process. The read-time sweep is used by both roles.
import { Module, type DynamicModule } from '@nestjs/common';
import type { AppConfig } from '../config/config.js';
import { createParser } from './parser-factory.js';
import { CvParser } from './cv-parser.js';
import { ParseJobController } from './parse-job.controller.js';
import { ParseJobService } from './parse-job.service.js';
import { ParseItemSweep } from './parse-sweep.js';

@Module({})
export class ParsingModule {
  static forRoot(config: AppConfig): DynamicModule {
    return {
      module: ParsingModule,
      controllers: config.role === 'worker' ? [ParseJobController] : [],
      providers: [
        { provide: CvParser, useFactory: () => createParser(config) },
        ParseJobService,
        ParseItemSweep,
      ],
      exports: [ParseItemSweep, ParseJobService],
    };
  }
}
