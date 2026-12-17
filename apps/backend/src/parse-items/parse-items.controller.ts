// getParseItem / listParseItems (T-039). [ADMIN, RECRUITER]: every signed-in TA user reads every item.
import { Controller, Inject, Param, Query } from '@nestjs/common';
import { Operation } from '../common/auth/operation.decorator.js';
import { Checker, integer, oneOf, uuidParam } from '../common/validation.js';
import { ParseItemsReadService } from './parse-items-read.service.js';

const LISTABLE = ['PARSED', 'FAILED', 'PROCESSING'] as const;

@Controller()
export class ParseItemsController {
  constructor(@Inject(ParseItemsReadService) private readonly read: ParseItemsReadService) {}

  /** INT-007.1 / INT-008.1: newest first; APPROVED and RESOLVED_MANUALLY never listed (BE-034 AC1). */
  @Operation('listParseItems')
  list(@Query() query: Record<string, unknown>) {
    const c = new Checker();
    for (const k of Object.keys(query))
      if (!['status', 'page', 'pageSize'].includes(k)) c.fail(k, 'unknown_parameter');
    const status = oneOf(c, 'status', query.status, LISTABLE);
    const page = integer(c, 'page', query.page, { min: 1, fallback: 1, fromQuery: true });
    const pageSize = integer(c, 'pageSize', query.pageSize, {
      min: 1,
      max: 100,
      fallback: 25,
      fromQuery: true,
    });
    c.done();
    return this.read.list(status as (typeof LISTABLE)[number], page as number, pageSize as number);
  }

  /** INT-006.6 (polled every 3 s) / INT-007.2. */
  @Operation('getParseItem')
  get(@Param('parseItemId') parseItemId: string) {
    return this.read.get(uuidParam('parseItemId', parseItemId));
  }
}
