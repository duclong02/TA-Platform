// Talent, position and value-list helpers for M1.2 set-up (T-021), through the API as the bootstrap
// Admin (or another signed-in request context). Like src/api.ts, these calls are set-up, never
// flow evidence: the flows a TC proves are driven through the UI inside `flowStep`.
// Shapes follow contracts/openapi.yaml (TalentInput, Talent, TalentSummary, Position, ValueList).
import type { APIRequestContext } from '@playwright/test';
import type { E2eTalent, E2eTalentInput } from '@tahub/synthdata';
import { API, expectStatus, write } from './api.ts';

export interface UserRef {
  id: string;
  displayName: string;
}
export interface Talent extends E2eTalentInput {
  id: string;
  version: number;
  owner: UserRef;
  reviewStatus: 'checked' | 'unchecked';
  consentStatus: 'given' | 'unknown' | 'withdrawn';
  provinceCode: string | null;
  applications: { id: string; statusCode: string; channelCode: string | null }[];
  updatedBy?: UserRef;
}
export interface Position {
  id: string;
  levelCode: string;
  departmentCode: string | null;
  title: string;
  version: number;
}
export interface ValueListItem {
  code: string;
  label_vi: string;
  label_en: string;
  hidden: boolean;
  inUse: boolean;
}
export interface ValueList {
  kind: 'status' | 'channel';
  version: number;
  values: ValueListItem[];
}
export interface Catalogues {
  provinces: { code: string; name: string }[];
  positions: Position[];
  levels: { code: string; meaning: string }[];
  lists: { status: ValueList; channel: ValueList };
}

export async function getCatalogues(req: APIRequestContext): Promise<Catalogues> {
  const prov = await expectStatus(await req.get(`${API}/provinces`), 200, 'listProvinces');
  const pos = await expectStatus(
    await req.get(`${API}/positions?page=1&pageSize=500`),
    200,
    'listPositions',
  );
  const lists = await expectStatus(await req.get(`${API}/value-lists`), 200, 'listValueLists');
  const p = (await pos.json()) as { items: Position[]; levels: Catalogues['levels'] };
  return {
    provinces: ((await prov.json()) as { items: Catalogues['provinces'] }).items,
    positions: p.items,
    levels: p.levels,
    lists: (await lists.json()) as Catalogues['lists'],
  };
}

export interface CreateOptions {
  provinceCode?: string | null;
  /** One application (position/status/channel) for TC-038 and the "value in use" check. */
  application?: { positionId: string | null; statusCode: string; channelCode: string | null };
}

/**
 * createTalent as set-up. A phone or e-mail that already exists (another run, or a deliberate
 * duplicate) answers 409 DUPLICATE_DECISION_REQUIRED: the talent is then created with
 * KEEP_SEPARATE for exactly the listed matches.
 */
export async function createTalent(
  req: APIRequestContext,
  t: E2eTalent,
  opts: CreateOptions = {},
): Promise<Talent> {
  const body: Record<string, unknown> = {
    talent: { ...t.input, provinceCode: opts.provinceCode ?? null },
    consent: { source: 'job_portal' },
    ...(opts.application ? { applications: [opts.application] } : {}),
  };
  let res = await write(req, 'post', '/talents', body);
  if (res.status() === 409) {
    const err = (await res.json()) as {
      code: string;
      details?: { matches?: { talentId: string }[] };
    };
    if (err.code === 'DUPLICATE_DECISION_REQUIRED' && err.details?.matches) {
      res = await write(req, 'post', '/talents', {
        ...body,
        duplicateDecision: {
          decision: 'KEEP_SEPARATE',
          acknowledgedMatchIds: err.details.matches.map((m) => m.talentId),
        },
      });
    }
  }
  await expectStatus(res, 201, 'createTalent');
  return (await res.json()) as Talent;
}

export async function getTalent(req: APIRequestContext, id: string): Promise<Talent> {
  const res = await expectStatus(await req.get(`${API}/talents/${id}`), 200, 'getTalent');
  return (await res.json()) as Talent;
}

/** updateTalent with the talent's current version (another user's save, TC-037 conflict). */
export async function patchTalent(
  req: APIRequestContext,
  id: string,
  changes: Record<string, unknown>,
): Promise<Talent> {
  const current = await getTalent(req, id);
  const res = await write(req, 'patch', `/talents/${id}`, { version: current.version, ...changes });
  await expectStatus(res, 200, 'updateTalent');
  return (await res.json()) as Talent;
}

export async function historyOf(
  req: APIRequestContext,
  id: string,
): Promise<{ actor: UserRef; action: string; field: string | null }[]> {
  const res = await expectStatus(
    await req.get(`${API}/talents/${id}/history?page=1&pageSize=100`),
    200,
    'listTalentHistory',
  );
  return (
    (await res.json()) as { items: { actor: UserRef; action: string; field: string | null }[] }
  ).items;
}
