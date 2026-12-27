// The job specs' own stand-ins work (green from the start), so that a red job spec means the job is
// missing or wrong, not the harness: migrated scratch database and seed rows, the pg_dump double and
// its failure modes, the canary scan of a custom-format dump, the storage layout.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import {
  BACKUP_BUCKET,
  World,
  createTemplate,
  dropDatabase,
  dumpKey,
  night,
  url,
} from './harness.ts';

let template: string;
let w: World;

before(async () => {
  template = await createTemplate();
  w = await World.create(template);
});
after(async () => {
  await w.destroy();
  await dropDatabase(template);
});

describe('job harness', () => {
  it('dumps through the double, finds the canary, and loses it after a delete', async () => {
    const canary = 'Bùi Văn Chim Sâu';
    const id = await w.addTalent(canary);
    const file = join(w.dir, 'storage', BACKUP_BUCKET, ...dumpKey(1).split('/'));
    mkdirSync(join(file, '..'), { recursive: true });
    const dump = (): void => {
      execFileSync(`${w.dir}/pg_dump`, [
        '--format=custom',
        '--compress=9',
        '--no-owner',
        `--file=${file}`,
        url(w.database),
      ]);
    };
    dump();
    assert.deepEqual(w.dumpKeys(), [dumpKey(1)]);
    assert.deepEqual(w.dumpsHolding(canary), [dumpKey(1)]);
    await w.deleteTalent(id, night(2));
    dump();
    assert.deepEqual(w.dumpsHolding(canary), []);
    assert.equal(w.pgDumpCalls(), 2);
  });

  it('the double fails or writes nothing on request', () => {
    w.pgDumpMode('exit');
    assert.equal(spawnSync(`${w.dir}/pg_dump`, [url(w.database)]).status, 1);
    w.pgDumpMode('empty');
    const r = spawnSync(`${w.dir}/pg_dump`, [url(w.database)]);
    assert.deepEqual([r.status, r.stdout.length], [0, 0]);
    w.pgDumpMode('ok');
  });

  it('a business write moves the write marker', async () => {
    const marker = async (): Promise<string> =>
      (await w.db.query(`SELECT last_write_at::text AS m FROM db_write_marker`)).rows[0]
        .m as string;
    const before = await marker();
    await w.write();
    assert.notEqual(await marker(), before);
  });
});
