// T-039: parse-item reads and CV file links (api role).
import { Module, type DynamicModule } from '@nestjs/common';
import { TalentsModule } from '../talents/talents.module.js';
import { ParseItemDecisionsService } from './parse-item-decisions.service.js';
import { ParseItemsReadService } from './parse-items-read.service.js';
import { ParseItemsController } from './parse-items.controller.js';

@Module({})
export class ParseItemsModule {
  /** `parsing`: the process's one ParsingModule (its sweep), shared with the in-process queue. */
  static forRoot(parsing: DynamicModule): DynamicModule {
    return {
      module: ParseItemsModule,
      imports: [parsing, TalentsModule],
      controllers: [ParseItemsController],
      providers: [ParseItemsReadService, ParseItemDecisionsService],
    };
  }
}
