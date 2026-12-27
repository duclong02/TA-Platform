// Set-up for the authorisation and proxy sweeps (T-056, T-067): disposable rows to aim at, and a
// VALID request for every ADMIN operation. Valid requests matter: if a guard were missing, a
// refused call would really have an effect, and `assertUntouched` would see it.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { APIRequestContext } from '@playwright/test';
import { makeE2eTalents } from '@tahub/synthdata';
import { parseContract } from '@tahub/workflow-graph';
import { expect } from '../fixtures.ts';
import { API, ensureUser, listUsers, type User } from '../api.ts';
import { CONTRACT_PATH, SYNTH_SEED } from '../env.ts';
import { createTalent, getCatalogues, type Talent } from '../talents.ts';
import { buildMatrix, type MatrixRow } from './matrix.ts';

export const matrix = (): MatrixRow[] =>
  buildMatrix(parseContract(readFileSync(CONTRACT_PATH, 'utf8')));

export interface Targets {
  tag: string;
  talent: Talent;
  victim: User;
  invitee: string;
  positionId: string;
  positionTitle: string;
  listCode: string;
  levelCode: string;
}

export async function makeTargets(admin: APIRequestContext, tag: string): Promise<Targets> {
  const fixture = makeE2eTalents(SYNTH_SEED, `sec-${tag}`, 0).nguyenVanA;
  const talent = await createTalent(admin, fixture);
  const slug = tag.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const victim = await ensureUser(admin, {
    email: `sec-victim-${slug}@example.test`,
    displayName: `Nạn Nhân ${tag}`,
    role: 'RECRUITER',
  });
  const catalogues = await getCatalogues(admin);
  return {
    tag,
    talent,
    victim,
    invitee: `sec-invitee-${slug}@example.test`,
    positionId: randomUUID(),
    positionTitle: `SEC position ${tag}`,
    listCode: `ZZ_SEC_${slug.replace(/-/g, '_').toUpperCase()}`.slice(0, 40),
    levelCode: catalogues.levels[0]?.code ?? 'CV',
  };
}

export interface ValidRequest {
  path: string;
  data?: unknown;
}

/** A request that would succeed for an Admin, per ADMIN operation. */
export async function adminRequest(
  admin: APIRequestContext,
  operationId: string,
  t: Targets,
): Promise<ValidRequest> {
  switch (operationId) {
    case 'inviteUser':
      return {
        path: '/users',
        data: { email: t.invitee, displayName: `Mời ${t.tag}`, role: 'ADMIN' },
      };
    case 'updateUser': {
      const current = (await listUsers(admin)).find((u) => u.id === t.victim.id);
      return {
        path: `/users/${t.victim.id}`,
        data: { version: current?.version ?? t.victim.version, displayName: `Đã sửa ${t.tag}` },
      };
    }
    case 'deleteTalent':
      return { path: `/talents/${t.talent.id}` };
    case 'upsertPosition':
      return {
        path: `/positions/${t.positionId}`,
        data: { levelCode: t.levelCode, title: t.positionTitle },
      };
    case 'updateValueList': {
      const { lists } = await getCatalogues(admin);
      const values = lists.channel.values.map(({ code, label_vi, label_en, hidden }) => ({
        code,
        label_vi,
        label_en,
        hidden,
      }));
      return {
        path: '/value-lists/channel',
        data: {
          version: lists.channel.version,
          values: [...values, { code: t.listCode, label_vi: t.tag, label_en: t.tag, hidden: true }],
        },
      };
    }
    case 'getUsage':
      return { path: '/admin/usage' };
    default:
      // A new ADMIN operation must get a valid request here, or the sweep fails (on purpose).
      throw new Error(`no valid request for ADMIN operation ${operationId}: add it to targets.ts`);
  }
}

/** Nothing an ADMIN operation could have done has happened. */
export async function assertUntouched(
  admin: APIRequestContext,
  t: Targets,
  why: string,
): Promise<void> {
  const users = await listUsers(admin);
  expect(
    users.some((u) => u.email === t.invitee),
    `${why}: inviteUser`,
  ).toBe(false);
  expect(users.find((u) => u.id === t.victim.id)?.displayName, `${why}: updateUser`).toBe(
    t.victim.displayName,
  );
  const talent = await admin.get(`${API}/talents/${t.talent.id}`);
  expect(talent.status(), `${why}: deleteTalent`).toBe(200);
  const catalogues = await getCatalogues(admin);
  expect(
    catalogues.positions.some((p) => p.title === t.positionTitle),
    `${why}: upsertPosition`,
  ).toBe(false);
  expect(
    catalogues.lists.channel.values.some((v) => v.code === t.listCode),
    `${why}: updateValueList`,
  ).toBe(false);
}
