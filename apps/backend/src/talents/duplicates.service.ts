// T-025 DuplicateService (BE-035, BE-012 AC4, Q-019, Q-054): talents that share a normalised phone
// or email (BE-011 match key) with new contact data. Shared by manual create and, in M1.3/M1.4,
// by approval and manual resolution (T-044/T-045), so it takes the transaction client.
// Matching uses the key only: names never trigger a match; landline and foreign numbers have no
// key and never match (T-023 default).
import { Injectable } from '@nestjs/common';
import type { components } from '@tahub/contracts';
import { AppError } from '../common/errors/app-error.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { DuplicateDecisionIn } from './talent-input.js';

export type DuplicateMatchDto = components['schemas']['DuplicateMatch'];
type Tx = Prisma.TransactionClient;

export interface ContactKey {
  type: 'phone' | 'email';
  key: string;
}

/** The match keys of contact input (contacts without a key are never matched). */
export function contactKeys(
  contacts: readonly { type: 'phone' | 'email'; normalizedValue: string | null }[],
): ContactKey[] {
  const seen = new Map<string, ContactKey>();
  for (const c of contacts)
    if (c.normalizedValue !== null)
      seen.set(`${c.type}:${c.normalizedValue}`, { type: c.type, key: c.normalizedValue });
  return [...seen.values()];
}

@Injectable()
export class DuplicateService {
  /**
   * Serialises creates that carry the same contact keys (one advisory lock per key, taken in a
   * fixed order), so two saves with the same new phone cannot both miss each other. Call first in
   * the transaction.
   */
  async lockKeys(tx: Tx, keys: readonly ContactKey[]): Promise<void> {
    const names = [...new Set(keys.map((k) => `tahub.contact:${k.key}`))].sort();
    for (const n of names)
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${n}, 0))`;
  }

  /** Every talent with one of the keys (all matches, Q-054), name then id order. */
  async findMatches(tx: Tx, keys: readonly ContactKey[]): Promise<DuplicateMatchDto[]> {
    if (keys.length === 0) return [];
    const values = keys.map((k) => k.key);
    const rows = await tx.$queryRaw<
      {
        talent_id: string;
        full_name: string;
        updated_at: Date;
        type: 'phone' | 'email';
        normalized_value: string;
        primary_phone: string | null;
        primary_email: string | null;
      }[]
    >`
      SELECT t.id AS talent_id, t.full_name, t.updated_at, c.type::text AS type, c.normalized_value,
             (SELECT p.value FROM talent_contacts p WHERE p.talent_id = t.id AND p.type = 'phone'
               ORDER BY p.is_primary DESC, p.sort_order, p.created_at, p.id LIMIT 1) AS primary_phone,
             (SELECT e.value FROM talent_contacts e WHERE e.talent_id = t.id AND e.type = 'email'
               ORDER BY e.is_primary DESC, e.sort_order, e.created_at, e.id LIMIT 1) AS primary_email
        FROM talent_contacts c JOIN talents t ON t.id = c.talent_id
       WHERE c.normalized_value = ANY(${values}::text[])
       ORDER BY t.full_name, t.id, c.type, c.normalized_value`;
    const wanted = new Set(keys.map((k) => `${k.type}:${k.key}`));
    const byTalent = new Map<string, DuplicateMatchDto>();
    for (const r of rows) {
      if (!wanted.has(`${r.type}:${r.normalized_value}`)) continue;
      let m = byTalent.get(r.talent_id);
      if (m === undefined) {
        m = {
          talentId: r.talent_id,
          fullName: r.full_name,
          primaryPhone: r.primary_phone,
          primaryEmail: r.primary_email,
          matchedOn: [],
          updatedAt: r.updated_at.toISOString(),
        };
        byTalent.set(r.talent_id, m);
      }
      if (!m.matchedOn.some((x) => x.type === r.type && x.value === r.normalized_value))
        m.matchedOn.push({ type: r.type, value: r.normalized_value });
    }
    return [...byTalent.values()];
  }

  /**
   * BE-035 decision rules, in this order (TC-135):
   * no decision while there are matches -> 409 DUPLICATE_DECISION_REQUIRED (all matches);
   * MERGE without a target -> 400 merge_target_missing; a target that is not a current match ->
   * 400 merge_target_not_a_match; acknowledgedMatchIds not equal to the current set -> 409 again.
   * @returns the merge target id, or null to create a new talent.
   */
  checkDecision(
    matches: readonly DuplicateMatchDto[],
    decision: DuplicateDecisionIn | undefined,
    path = 'duplicateDecision',
  ): string | null {
    const ids = matches.map((m) => m.talentId);
    if (decision?.decision === 'MERGE') {
      if (decision.mergeIntoTalentId === undefined)
        throw new AppError('VALIDATION_FAILED', {
          fields: [{ path: `${path}.mergeIntoTalentId`, rule: 'merge_target_missing' }],
        });
      if (!ids.includes(decision.mergeIntoTalentId))
        throw new AppError('VALIDATION_FAILED', {
          fields: [{ path: `${path}.mergeIntoTalentId`, rule: 'merge_target_not_a_match' }],
        });
    }
    if (matches.length === 0) return null;
    const ack = new Set(decision?.acknowledgedMatchIds ?? []);
    if (decision === undefined || ack.size !== ids.length || ids.some((id) => !ack.has(id)))
      throw new AppError('DUPLICATE_DECISION_REQUIRED', { matches: [...matches] });
    return decision.decision === 'MERGE' ? (decision.mergeIntoTalentId as string) : null;
  }
}
