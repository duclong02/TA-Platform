// getParseItem / listParseItems (T-039); approveParseItem (T-044), resolveParseItemManually (T-045). [ADMIN, RECRUITER]: every signed-in TA user reads every item.
import { Body, Controller, HttpCode, Inject, Param, Query, Req } from '@nestjs/common';
import type { RequestWithSession } from '../common/auth/roles.guard.js';
import { Operation } from '../common/auth/operation.decorator.js';
import { Checker, integer, isObject, objectBody, oneOf, uuidParam } from '../common/validation.js';
import {
  applicationInput,
  consentInput,
  duplicateDecisionInput,
  TALENT_INPUT_FIELDS,
  talentFields,
} from '../talents/talent-input.js';
import { ParseItemDecisionsService, type DecisionIn } from './parse-item-decisions.service.js';
import { ParseItemsReadService } from './parse-items-read.service.js';

const actor = (req: RequestWithSession): string => (req.principal as { userId: string }).userId;

/** ApproveParseItemRequest / ResolveParseItemRequest (same shape). */
function decisionBody(body: unknown): DecisionIn {
  const c = new Checker();
  const b = objectBody(c, body, [
    'version',
    'talent',
    'consent',
    'application',
    'duplicateDecision',
  ]);
  const version = integer(c, 'version', b.version, { min: 1 });
  let talent: ReturnType<typeof talentFields> = {};
  if (b.talent === undefined) c.fail('talent', 'required');
  else if (!isObject(b.talent)) c.fail('talent', 'object');
  else {
    for (const k of Object.keys(b.talent))
      if (!TALENT_INPUT_FIELDS.includes(k)) c.fail(`talent.${k}`, 'unknown_field');
    talent = talentFields(c, 'talent.', b.talent, true);
  }
  const consent = consentInput(c, 'consent', b.consent);
  const application = applicationInput(c, 'application', b.application);
  if (application?.id) c.fail('application.id', 'not_allowed_on_create');
  const decision = duplicateDecisionInput(c, 'duplicateDecision', b.duplicateDecision);
  c.done();
  return {
    version: version as number,
    talent: talent as typeof talent & { fullName: string },
    consent: consent as NonNullable<typeof consent>,
    ...(application ? { application } : {}),
    ...(decision ? { duplicateDecision: decision } : {}),
  };
}

const LISTABLE = ['PARSED', 'FAILED', 'PROCESSING'] as const;

@Controller()
export class ParseItemsController {
  constructor(
    @Inject(ParseItemsReadService) private readonly read: ParseItemsReadService,
    @Inject(ParseItemDecisionsService) private readonly decisions: ParseItemDecisionsService,
  ) {}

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

  /** INT-007.4 / .4d / .4v (T-044). [ADMIN, RECRUITER]. */
  @Operation('approveParseItem')
  @HttpCode(200)
  approve(@Req() req: RequestWithSession, @Param('parseItemId') id: string, @Body() body: unknown) {
    const parseItemId = uuidParam('parseItemId', id);
    return this.decisions.approve(actor(req), parseItemId, decisionBody(body));
  }

  /** INT-008.3 / .3d / .3v (T-045): FAILED items only (Q-020). [ADMIN, RECRUITER]. */
  @Operation('resolveParseItemManually')
  @HttpCode(200)
  resolve(@Req() req: RequestWithSession, @Param('parseItemId') id: string, @Body() body: unknown) {
    const parseItemId = uuidParam('parseItemId', id);
    return this.decisions.resolve(actor(req), parseItemId, decisionBody(body));
  }
}
