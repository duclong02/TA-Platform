// approveParseItem (T-044) and resolveParseItemManually (T-045): BE-033 AC1-AC2, BE-034 AC1/AC3/
// AC4, BE-035 AC1-AC3, BE-010 AC3, BR-006/007/008/012/013; INT-007.4/.4d/.4v, INT-008.3/.3d/.3v.
// One transaction (sequence 1.3 of the plan):
// 1. lock the parse item row (FOR UPDATE), then check its status and version: an item already
//    APPROVED / RESOLVED_MANUALLY → 409 VERSION_CONFLICT with details.current (status, who, when);
//    any other wrong status → 409 INVALID_STATE (approve needs PARSED, resolve needs FAILED, Q-020);
//    a stale version → 409 VERSION_CONFLICT;
// 2. the create-or-merge step of the talent write service in the same transaction: duplicate
//    re-check against the acknowledged set (409 DUPLICATE_DECISION_REQUIRED), the merge-target rule
//    (400 VALIDATION_FAILED), talent `checked`, consent `given` from the request, one application
//    linked to the CV file (position/channel optional, status NEW, applied date = upload date),
//    provenance, history and audit;
// 3. the item becomes APPROVED / RESOLVED_MANUALLY with resolver, time and talent; audit entry.
// Any error rolls back everything: nothing partial is ever stored (TC-077, TC-081 AC4).
// There is deliberately no discard, retry or replace operation (Q-038).
import { Inject, Injectable } from '@nestjs/common';
import type { components } from '@tahub/contracts';
import { AuditService } from '../audit/audit.service.js';
import { Clock } from '../clock/clock.js';
import { AppError } from '../common/errors/app-error.js';
import { DATABASE, type Database } from '../database/database.module.js';
import type { TalentDraft } from '../parsing/cv-parser.js';
import type {
  ApplicationIn,
  ConsentIn,
  DuplicateDecisionIn,
  TalentFieldsIn,
} from '../talents/talent-input.js';
import { TalentsWriteService, todayInVietnam } from '../talents/talents-write.service.js';

type Outcome = components['schemas']['ParseItemOutcome'];

export interface DecisionIn {
  version: number;
  talent: TalentFieldsIn & { fullName: string };
  consent: ConsentIn;
  application?: ApplicationIn;
  duplicateDecision?: DuplicateDecisionIn;
}

type Kind = 'approve' | 'resolve';
const NEEDS = { approve: 'PARSED', resolve: 'FAILED' } as const;
const BECOMES = { approve: 'APPROVED', resolve: 'RESOLVED_MANUALLY' } as const;
const AUDIT = { approve: 'parse_item.approve', resolve: 'parse_item.resolve_manually' } as const;

@Injectable()
export class ParseItemDecisionsService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(TalentsWriteService) private readonly talents: TalentsWriteService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(Clock) private readonly clock: Clock,
  ) {}

  approve(actorId: string, id: string, input: DecisionIn): Promise<Outcome> {
    return this.decide('approve', actorId, id, input);
  }

  resolve(actorId: string, id: string, input: DecisionIn): Promise<Outcome> {
    return this.decide('resolve', actorId, id, input);
  }

  private decide(kind: Kind, actorId: string, id: string, input: DecisionIn): Promise<Outcome> {
    return this.db.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        { id: string }[]
      >`SELECT id FROM parse_items WHERE id = ${id}::uuid FOR UPDATE`;
      if (locked.length === 0) throw new AppError('NOT_FOUND');
      const item = await tx.parseItem.findUniqueOrThrow({
        where: { id },
        include: { resolvedBy: { select: { id: true, displayName: true } } },
      });
      const conflict = () =>
        new AppError('VERSION_CONFLICT', {
          current: {
            version: item.version,
            status: item.status,
            updatedAt: item.updatedAt.toISOString(),
            ...(item.resolvedBy ? { updatedBy: item.resolvedBy } : {}),
          },
        });
      if (item.status === 'APPROVED' || item.status === 'RESOLVED_MANUALLY') throw conflict();
      if (item.status !== NEEDS[kind]) throw new AppError('INVALID_STATE');
      if (item.version !== input.version) throw conflict();

      const me = await tx.user.findUniqueOrThrow({
        where: { id: actorId },
        select: { id: true, displayName: true },
      });
      const { talent, merged } = await this.talents.createWithin(
        tx,
        actorId,
        {
          talent: input.talent,
          consent: input.consent,
          applications: [input.application ?? { positionId: null, channelCode: null }],
          ...(input.duplicateDecision ? { duplicateDecision: input.duplicateDecision } : {}),
        },
        {
          cvFileId: item.cvFileId,
          uploadDate: todayInVietnam(item.createdAt),
          ...(kind === 'approve'
            ? { approval: { by: me, draft: (item.draft as TalentDraft | null) ?? null } }
            : {}),
        },
        () => 'application',
      );
      const now = this.clock.now();
      await tx.parseItem.update({
        where: { id },
        data: {
          status: BECOMES[kind],
          // parse_items_failed_reasons_check: only FAILED carries reasons; the codes it had are
          // kept in the audit entry.
          reasons: [],
          resolvedById: actorId,
          resolvedAt: now,
          talentId: talent.id,
          version: { increment: 1 },
          updatedAt: now,
        },
      });
      await this.audit.record(
        {
          action: AUDIT[kind],
          actorId,
          subjectType: 'parse_item',
          subjectId: id,
          meta: {
            talentId: talent.id,
            merged,
            version: item.version + 1,
            ...(kind === 'resolve' ? { reasons: item.reasons } : {}),
          },
        },
        tx,
      );
      return { parseItemId: id, status: BECOMES[kind], talentId: talent.id, merged };
    });
  }
}
