// T-024/T-025 talent routes. Every signed-in user may read and edit any talent (BR-003); the
// search text travels in the POST body, never in a URL, and is never logged (G2-05, NFR-005).
import { Body, Controller, HttpCode, Inject, Param, Query, Req } from '@nestjs/common';
import type { RequestWithSession } from '../common/auth/roles.guard.js';
import { Operation } from '../common/auth/operation.decorator.js';
import { Checker, integer, isObject, objectBody, oneOf, uuidParam } from '../common/validation.js';
import {
  applications,
  consentInput,
  duplicateDecisionInput,
  TALENT_INPUT_FIELDS,
  talentFields,
  withdrawalInput,
} from './talent-input.js';
import { TalentsDeleteService } from './talents-delete.service.js';
import { TalentsReadService } from './talents-read.service.js';
import { TalentsWriteService } from './talents-write.service.js';

const actor = (req: RequestWithSession): string => (req.principal as { userId: string }).userId;

const REVIEW: readonly ('checked' | 'unchecked')[] = ['checked', 'unchecked'];

@Controller()
export class TalentsController {
  constructor(
    @Inject(TalentsReadService) private readonly read: TalentsReadService,
    @Inject(TalentsWriteService) private readonly write: TalentsWriteService,
    @Inject(TalentsDeleteService) private readonly removal: TalentsDeleteService,
  ) {}

  /** INT-005.1 / .1d / .2. [ADMIN, RECRUITER]. 201 (created, or merged into the chosen talent). */
  @Operation('createTalent')
  @HttpCode(201)
  create(@Req() req: RequestWithSession, @Body() body: unknown) {
    const c = new Checker();
    const b = objectBody(c, body, ['talent', 'consent', 'applications', 'duplicateDecision']);
    let talent: ReturnType<typeof talentFields> = {};
    if (b.talent === undefined) c.fail('talent', 'required');
    else if (!isObject(b.talent)) c.fail('talent', 'object');
    else {
      for (const k of Object.keys(b.talent))
        if (!TALENT_INPUT_FIELDS.includes(k)) c.fail(`talent.${k}`, 'unknown_field');
      talent = talentFields(c, 'talent.', b.talent, true);
    }
    const consent = consentInput(c, 'consent', b.consent);
    const apps = applications(c, 'applications', b.applications, 20) ?? [];
    apps.forEach((a, i) => {
      if (a.id) c.fail(`applications[${i}].id`, 'not_allowed_on_create');
    });
    const decision = duplicateDecisionInput(c, 'duplicateDecision', b.duplicateDecision);
    c.done();
    return this.write.create(actor(req), {
      talent: talent as typeof talent & { fullName: string },
      consent: consent as NonNullable<typeof consent>,
      applications: apps,
      ...(decision ? { duplicateDecision: decision } : {}),
    });
  }

  /** INT-004.3 / .3x. [ADMIN, RECRUITER]. */
  @Operation('updateTalent')
  update(
    @Req() req: RequestWithSession,
    @Param('talentId') talentId: string,
    @Body() body: unknown,
  ) {
    const id = uuidParam('talentId', talentId);
    const c = new Checker();
    const b = objectBody(c, body, [
      'version',
      ...TALENT_INPUT_FIELDS,
      'applications',
      'consentWithdrawal',
    ]);
    const version = integer(c, 'version', b.version, { min: 1 });
    const fields = talentFields(c, '', b, false);
    const apps = applications(c, 'applications', b.applications, 50);
    const withdrawal = withdrawalInput(c, 'consentWithdrawal', b.consentWithdrawal);
    if (Object.keys(b).filter((k) => k !== 'version').length === 0)
      c.fail('body', 'min_properties');
    c.done();
    return this.write.update(actor(req), id, {
      version: version as number,
      fields,
      ...(apps === undefined ? {} : { applications: apps }),
      ...(withdrawal ? { consentWithdrawal: withdrawal } : {}),
    });
  }

  /** INT-009.1. [ADMIN]. Permanent (BE-014). */
  @Operation('deleteTalent')
  @HttpCode(204)
  remove(@Req() req: RequestWithSession, @Param('talentId') talentId: string) {
    return this.removal.delete(actor(req), uuidParam('talentId', talentId));
  }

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
