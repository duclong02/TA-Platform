// T-024/T-025 talent routes. Every signed-in user may read and edit any talent (BR-003); the
// search text travels in the POST body, never in a URL, and is never logged (G2-05, NFR-005).
import { Body, Controller, HttpCode, Inject, Param, Query } from '@nestjs/common';
import { Operation } from '../common/auth/operation.decorator.js';
import { Checker, integer, objectBody, oneOf, uuidParam } from '../common/validation.js';
import { TalentsReadService } from './talents-read.service.js';

const REVIEW: readonly ('checked' | 'unchecked')[] = ['checked', 'unchecked'];

@Controller()
export class TalentsController {
  constructor(@Inject(TalentsReadService) private readonly read: TalentsReadService) {}

  /** INT-004.1. [ADMIN, RECRUITER]. POST /talents/search {q, reviewStatus, page, pageSize}. */
  @Operation('listTalents')
  @HttpCode(200)
  search(@Body() body: unknown) {
    const c = new Checker();
    const b = objectBody(c, body, ['q', 'reviewStatus', 'page', 'pageSize']);
    let q: string | undefined;
    if (b.q !== undefined) {
      if (typeof b.q !== 'string') c.fail('q', 'string');
      else if ([...b.q].length > 200) c.fail('q', 'too_long');
      else q = b.q;
    }
    const reviewStatus = oneOf(c, 'reviewStatus', b.reviewStatus, REVIEW, false);
    const page = integer(c, 'page', b.page, { min: 1, fallback: 1 });
    const pageSize = integer(c, 'pageSize', b.pageSize, { min: 1, max: 100, fallback: 25 });
    c.done();
    return this.read.search({
      ...(q === undefined ? {} : { q }),
      ...(reviewStatus === undefined ? {} : { reviewStatus }),
      page: page as number,
      pageSize: pageSize as number,
    });
  }

  /** INT-004.2. [ADMIN, RECRUITER]. */
  @Operation('getTalent')
  get(@Param('talentId') talentId: string) {
    return this.read.get(uuidParam('talentId', talentId));
  }

  /** INT-004.4. [ADMIN, RECRUITER]. */
  @Operation('listTalentHistory')
  history(@Param('talentId') talentId: string, @Query() query: Record<string, unknown>) {
    const id = uuidParam('talentId', talentId);
    const c = new Checker();
    for (const k of Object.keys(query))
      if (!['page', 'pageSize'].includes(k)) c.fail(k, 'unknown_parameter');
    const page = integer(c, 'page', query.page, { min: 1, fallback: 1, fromQuery: true });
    const pageSize = integer(c, 'pageSize', query.pageSize, {
      min: 1,
      max: 100,
      fallback: 25,
      fromQuery: true,
    });
    c.done();
    return this.read.history(id, page as number, pageSize as number);
  }
}
