// T-048 (written red, before T-053): the monthly restore test (ADR-0012).
// TC-099 (BE-045 AC2): the newest dump restores into a scratch database, and the result is logged
// with date, dump name and duration and recorded in backup_runs; a dump that cannot be restored is a
// failed run, not a silent success.
// The 20,000-talent restore with row counts and checksums is the staging run of TC-099 (T-053).
import assert from 'node:assert/strict';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import {
  BACKUP_BUCKET,
  EGRESS_LIMIT,
  OPS_BUCKET,
  World,
  createTemplate,
  databaseNames,
  dropDatabase,
  dumpKey,
  night,
} from './harness.ts';
import { jobEntry, runJob, type JobRun } from './job-contract.ts';
import { PG_ADMIN_URL } from '../src/env.ts';

let template: string;
let w: World;

before(async () => {
  template = await createTemplate();
});
after(async () => {
  await dropDatabase(template);
});
beforeEach(async () => {
  w = await World.create(template);
});
afterEach(async () => {
  await w.destroy();
});

async function dumpNight(n: number): Promise<void> {
  w.put(
    OPS_BUCKET,
    'ops/neon-usage.json',
    JSON.stringify({
      readAt: night(n),
      dataTransferBytes: 0,
      computeTimeSeconds: 0,
      periodStart: '2026-12-01T00:00:00Z',
      periodEnd: '2027-01-01T00:00:00Z',
    }),
  );
  const r = await runJob('backup', {
    ...w.env('backup', night(n)),
    NEON_EGRESS_LIMIT_BYTES: String(EGRESS_LIMIT),
    PG_DUMP_BIN: `${w.dir}/pg_dump`,
  });
  assert.equal(r.code, 0, `${r.stdout}\n${r.stderr}`);
}

const restore = (n: number): Promise<JobRun> =>
  runJob('restore-test', {
    ...w.env('restore-test', night(n)),
    RESTORE_SCRATCH_ADMIN_URL: PG_ADMIN_URL,
  });

describe('TC-099 monthly restore test (BE-045 AC2)', () => {
  it('TC-099 restores the newest dump and records and logs the result', async () => {
    jobEntry('restore-test');
    for (const name of ['Phạm Văn Một', 'Phạm Thị Hai', 'Đỗ Văn Ba']) await w.addTalent(name);
    await dumpNight(1);
    await w.write();
    await dumpNight(2);
    const databases = await databaseNames();
    const r = await restore(3);
    assert.equal(r.code, 0, `${r.stdout}\n${r.stderr}`);
    const row = (await w.runs()).at(-1);
    assert.deepEqual([row?.kind, row?.result], ['restore_test', 'ok']);
    const line = r.logs.find((l) => l.metric === 'restore_test');
    assert.ok(line, 'a restore_test log line');
    assert.equal(line.dump, dumpKey(2), 'the newest dump');
    assert.equal(line.result, 'ok');
    assert.equal(typeof line.durationMs, 'number');
    assert.ok(!r.stdout.includes('Phạm'), 'no personal data in the log');
    // Other test files create their own databases; the job must leave none of its own behind.
    const left = (await databaseNames()).filter(
      (d) => !databases.includes(d) && !d.startsWith('tahub_jobs_'),
    );
    assert.deepEqual(left, [], 'the scratch database is dropped');
  });

  it('TC-099 a dump that cannot be restored fails the run and says so', async () => {
    await w.addTalent('Phạm Văn Một');
    await dumpNight(1);
    w.put(BACKUP_BUCKET, dumpKey(1), 'PGDMP this is not a dump');
    const r = await restore(2);
    assert.notEqual(r.code, 0);
    const row = (await w.runs()).at(-1);
    assert.deepEqual([row?.kind, row?.result], ['restore_test', 'failed']);
    assert.equal(r.logs.find((l) => l.metric === 'restore_test')?.result, 'failed');
  });
});
