// TC-106 generator (T-056): the authorisation matrix is read from the contract's `x-roles`, so the
// tests and the contract cannot disagree. Pure functions (unit-tested in test/security.test.ts).
// The generator FAILS (throws) when an operation has no `x-roles`, a combination outside the four
// allowed ones, or when the PUBLIC / INTERNAL sets differ from the agreed ones (TEST_PLAN TC-106).
import type { parseContract } from '@tahub/workflow-graph';

type Contract = ReturnType<typeof parseContract>;

export type Access = 'PUBLIC' | 'INTERNAL' | 'ADMIN_ONLY' | 'ANY_SESSION';

export interface MatrixRow {
  operationId: string;
  method: string;
  /** Contract path, without the server base path. */
  path: string;
  access: Access;
}

export const PUBLIC_OPERATIONS: readonly string[] = [
  'confirmSignInLink',
  'getHealth',
  'requestSignInLink',
];
export const INTERNAL_OPERATIONS: readonly string[] = ['runMaintenance', 'runParseJob'];

const ACCESS_BY_TAGS: Readonly<Record<string, Access>> = {
  PUBLIC: 'PUBLIC',
  INTERNAL: 'INTERNAL',
  ADMIN: 'ADMIN_ONLY',
  'ADMIN,RECRUITER': 'ANY_SESSION',
};

const sameSet = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && [...a].sort().join() === [...b].sort().join();

export function buildMatrix(contract: Contract): MatrixRow[] {
  const problems: string[] = [];
  const rows: MatrixRow[] = [];
  for (const op of contract.operations) {
    if (op.roles === undefined || op.roles.length === 0) {
      problems.push(`${op.operationId}: no x-roles`);
      continue;
    }
    const access = ACCESS_BY_TAGS[[...op.roles].sort().join()];
    if (access === undefined) {
      problems.push(`${op.operationId}: x-roles [${op.roles.join(', ')}] is not an allowed set`);
      continue;
    }
    rows.push({ operationId: op.operationId, method: op.method, path: op.path, access });
  }
  if (problems.length === 0) {
    const ids = (a: Access): string[] =>
      rows.filter((r) => r.access === a).map((r) => r.operationId);
    if (!sameSet(ids('PUBLIC'), PUBLIC_OPERATIONS))
      problems.push(`PUBLIC operations are [${ids('PUBLIC').join(', ')}]`);
    if (!sameSet(ids('INTERNAL'), INTERNAL_OPERATIONS))
      problems.push(`INTERNAL operations are [${ids('INTERNAL').join(', ')}]`);
  }
  if (problems.length > 0) throw new Error(`authz matrix: ${problems.join('; ')}`);
  return rows;
}

export function countByAccess(rows: readonly MatrixRow[]): Record<Access, number> {
  const out: Record<Access, number> = { PUBLIC: 0, INTERNAL: 0, ADMIN_ONLY: 0, ANY_SESSION: 0 };
  for (const r of rows) out[r.access]++;
  return out;
}

/** Fills every `{param}` of a contract path from `params`, else with `fallback()`. */
export function fillPath(
  path: string,
  params: Readonly<Record<string, string>>,
  fallback: () => string,
): string {
  return path.replace(/\{([^}]+)\}/g, (_m, name: string) =>
    encodeURIComponent(params[name] ?? (name === 'kind' ? 'channel' : fallback())),
  );
}

export const isStateChanging = (method: string): boolean =>
  !['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase());
