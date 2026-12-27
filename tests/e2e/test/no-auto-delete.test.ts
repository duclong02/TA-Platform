// T-048, TC-114 (BR-002, BE-003 AC1, BE-010 statement), static half: M1 has no bulk export and no
// retention or auto-delete operation or job. Green from the start; it fails when a later change adds
// one without a new requirement. The behaviour half (nothing disappears after 100 days) is
// specs/m1.5/no-auto-delete.clock.spec.ts.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { parseContract } from '@tahub/workflow-graph';
import { CONTRACT_PATH, REPO_ROOT } from '../src/env.ts';

const text = readFileSync(CONTRACT_PATH, 'utf8');
const operations = parseContract(text).operations;
const FORBIDDEN = /export|download|bulk|purge|retention|anonymi[sz]e|expire|archive|cleanup/i;

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return e.name === 'generated' ? [] : sources(p);
    return /\.ts$/.test(e.name) && !/spec\.ts$/.test(e.name) ? [p] : [];
  });
}

describe('TC-114 no export and no automatic deletion exist in M1', () => {
  it('TC-114 the contract has no export, purge or retention operation and no file export', () => {
    assert.ok(operations.length > 20, 'the contract was read');
    assert.deepEqual(
      operations
        .filter((o) => FORBIDDEN.test(`${o.operationId} ${o.path}`))
        .map((o) => o.operationId),
      [],
    );
    assert.doesNotMatch(
      text,
      /text\/csv|spreadsheetml|application\/zip|application\/vnd\.ms-excel/,
    );
  });

  it('TC-114 the only DELETE operations are sign-out and the Admin permanent delete', () => {
    const deletes = operations.filter((o) => o.method.toUpperCase() === 'DELETE');
    assert.deepEqual(deletes.map((o) => o.operationId).sort(), ['deleteTalent', 'signOut']);
    assert.deepEqual(deletes.find((o) => o.operationId === 'deleteTalent')?.roles, ['ADMIN']);
  });

  it('TC-114 the scheduled jobs are maintenance, ops, backup and restore test, nothing else', () => {
    const script = readFileSync(join(REPO_ROOT, 'infra/gcp/85-scheduler.sh'), 'utf8');
    assert.deepEqual([...script.matchAll(/^schedule_job ([a-z-]+) /gm)].map((m) => m[1]).sort(), [
      'backup-daily',
      'maintenance-hourly',
      'ops-hourly',
      'restore-test-monthly',
    ]);
    const jobs = join(REPO_ROOT, 'apps/backend/src/jobs');
    if (existsSync(jobs)) {
      const extra = readdirSync(jobs, { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .map((e) => e.name)
        .filter((n) => !['backup', 'restore-test', 'ops', 'shared'].includes(n));
      assert.deepEqual(extra, []);
    }
  });

  it('TC-114 only the talents module deletes talent rows', () => {
    const src = join(REPO_ROOT, 'apps/backend/src');
    const offenders = sources(src).filter(
      (f) =>
        !f.startsWith(join(src, 'talents')) &&
        /\btalent\.(delete|deleteMany)\(|DELETE\s+FROM\s+"?talents\b|TRUNCATE\s+"?talents\b/i.test(
          readFileSync(f, 'utf8'),
        ),
    );
    assert.deepEqual(offenders, []);
  });
});
