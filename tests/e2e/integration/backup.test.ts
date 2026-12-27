// T-048 (written red, before T-053): the nightly backup job (ADR-0012 rounds 2 and 3).
// TC-098 (BE-045 AC1), TC-137 (unchanged days), TC-138 a-k (egress, Q-057, Q-058, AC3; j and k are
// in the TC-151 block),
// TC-151 a-i and TC-042 (AC4, BE-014 AC1).
// The job's interface is integration/job-contract.ts. Nights are injected with TEST_NOW; the dumps
// are real pg_dump files of a scratch database, scanned with pg_restore for the deleted talent.
// NOT covered here: the exact 90.0% and 100.0% boundaries of TC-138 b and g (they depend on how the
// job estimates the next dump's size: apps/backend/src/jobs/backup/policy.spec.ts), and everything
// that needs the real staging bucket (TC-138 l/m, TC-151 j/k: TEST_PLAN 5.2.1, no script yet).
import assert from 'node:assert/strict';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import {
  ADMINS,
  BACKUP_BUCKET,
  EGRESS_LIMIT,
  ONE_EACH,
  OPS_BUCKET,
  World,
  at,
  createTemplate,
  day,
  dropDatabase,
  dumpKey,
  night,
  range,
  recipients,
  sha256,
  type Mail,
} from './harness.ts';
import { runJob, type JobRun } from './job-contract.ts';

const CANARY = 'Lê Thị Chim Hoàng Yến';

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
  w.put(
    OPS_BUCKET,
    'ops/alert-recipients.json',
    JSON.stringify({ readAt: night(1), emails: ADMINS }),
  );
});
afterEach(async () => {
  await w.destroy();
});

interface Night {
  /** Month-to-date Neon egress in percent of the limit, as tahub-ops last wrote it. */
  egress?: number;
  env?: Record<string, string>;
  now?: string;
}

async function backup(n: number, o: Night = {}): Promise<JobRun> {
  const now = o.now ?? night(n);
  w.put(
    OPS_BUCKET,
    'ops/neon-usage.json',
    JSON.stringify({
      readAt: new Date(Date.parse(now) - 10 * 60_000).toISOString(),
      dataTransferBytes: Math.round(((o.egress ?? 10) / 100) * EGRESS_LIMIT),
      computeTimeSeconds: 3600,
      periodStart: '2026-12-01T00:00:00Z',
      periodEnd: '2027-01-01T00:00:00Z',
    }),
  );
  return runJob('backup', {
    ...w.env('backup', now),
    NEON_EGRESS_LIMIT_BYTES: String(EGRESS_LIMIT),
    PG_DUMP_BIN: `${w.dir}/pg_dump`,
    ...o.env,
  });
}

/** A night that must succeed (also copies and skips). */
async function ok(n: number, o: Night = {}): Promise<JobRun> {
  const r = await backup(n, o);
  assert.equal(r.code, 0, `night ${day(n)} exit ${r.code}\n${r.stdout}\n${r.stderr}`);
  return r;
}

/** Nights with a business write before each, so each is a real dump. */
async function dumpNights(days: number[], egress = 10): Promise<void> {
  for (const n of days) {
    await w.write();
    await ok(n, { egress });
  }
}

const keys = (days: number[]): string[] => days.map(dumpKey);
const lastRun = async () => (await w.runs()).at(-1);

function urgentSkip(mails: Mail[], deletedData: boolean): void {
  assert.deepEqual(recipients(mails), ONE_EACH, 'one urgent alert to each active Admin only');
  for (const m of mails) {
    assert.match(m.subject, /URGENT/);
    assert.match(m.subject, /KHẨN/);
    assert.equal(/deleted data/i.test(m.text), deletedData, 'deleted-data wording');
    assert.ok(!m.text.includes(CANARY), 'no personal data in the mail');
  }
}

describe('TC-098 daily backup, 7 kept (BE-045 AC1)', () => {
  it('TC-098 eight nightly runs leave exactly the 7 newest dumps, each recorded with size and hash', async () => {
    await w.addTalent(CANARY);
    await dumpNights(range(1, 8));
    assert.deepEqual(w.dumpKeys(), keys(range(2, 8)));
    assert.equal(w.pgDumpCalls(), 8);
    const runs = await w.runs();
    assert.deepEqual(
      runs.map((r) => [r.run_date, r.kind, r.forced, r.result]),
      range(1, 8).map((n) => [day(n), 'dump', false, 'ok']),
    );
    const newest = w.dumps().at(-1);
    assert.equal(runs.at(-1)?.sha256, newest?.sha256);
    assert.equal(runs.at(-1)?.bytes, newest?.bytes);
    assert.deepEqual(w.dumpsHolding(CANARY), keys(range(2, 8)), 'real dumps of the database');
  });

  it('TC-098 the file is named by the Asia/Ho_Chi_Minh date; BACKUP_DATE_OVERRIDE sets it', async () => {
    await w.write();
    await ok(10, { now: '2026-12-10T16:59:00Z' }); // 23:59 ICT on the 10th
    await w.write();
    await ok(11, { now: '2026-12-10T19:30:00Z' }); // 02:30 ICT on the 11th
    assert.deepEqual(w.dumpKeys(), keys([10, 11]));
    await w.write();
    await ok(12, { env: { BACKUP_DATE_OVERRIDE: day(20) } });
    assert.deepEqual(w.dumpKeys(), keys([10, 11, 20]));
  });
});

describe('TC-137 a day without writes costs no Neon egress', () => {
  it('TC-137 the previous dump is copied, not dumped again; a second run that night adds nothing', async () => {
    await w.addTalent(CANARY);
    await dumpNights([1]);
    await ok(2);
    assert.equal(w.pgDumpCalls(), 1, 'no pg_dump on an unchanged day');
    const [first, copy] = w.dumps();
    assert.equal(copy?.key, dumpKey(2));
    assert.equal(copy?.sha256, first?.sha256, 'byte-identical copy');
    assert.equal((await lastRun())?.kind, 'copy_unchanged');
    assert.equal((await lastRun())?.bytes, first?.bytes);
    const before = w.dumps();
    await ok(2);
    assert.deepEqual(w.dumps(), before);
    assert.equal(w.pgDumpCalls(), 1);
  });

  it('TC-137 a permanent deletion counts as a write: the next night is a real dump without the talent', async () => {
    const id = await w.addTalent(CANARY);
    await dumpNights([1]);
    await w.deleteTalent(id, at(1, 14));
    await ok(2);
    assert.equal(w.pgDumpCalls(), 2);
    assert.equal((await lastRun())?.kind, 'dump');
    assert.ok(!w.restoreSql(dumpKey(2)).includes(CANARY));
  });
});

describe('TC-138 egress fail-safe (Q-057) and deletion wins (Q-058, BE-045 AC3)', () => {
  it('TC-138 89.9% dumps; 90% skips, keeps everything and sends one urgent alert; a new month dumps', async () => {
    await dumpNights(range(1, 7));
    await w.write();
    await ok(8, { egress: 89.9 });
    assert.deepEqual(w.dumpKeys(), keys(range(2, 8)));
    w.newMail();
    const before = w.dumps();
    const calls = w.pgDumpCalls();
    await w.write();
    await ok(9, { egress: 90.1 });
    assert.equal(w.pgDumpCalls(), calls, 'no pg_dump');
    assert.deepEqual(w.dumps(), before, 'nothing added or deleted');
    assert.equal((await lastRun())?.kind, 'skipped_quota');
    urgentSkip(w.newMail(), false);
    await ok(9, { egress: 90.1 });
    assert.deepEqual(w.newMail(), [], 'no second urgent mail for the same night');
    await ok(10, { egress: 3 });
    assert.equal(w.pgDumpCalls(), calls + 1);
  });

  it('TC-138 after a deletion a night at 95% still takes a forced dump (AC3)', async () => {
    const id = await w.addTalent(CANARY);
    await dumpNights(range(1, 7));
    await w.deleteTalent(id, at(7, 14));
    w.newMail();
    await ok(8, { egress: 95 });
    assert.deepEqual(
      [(await lastRun())?.kind, (await lastRun())?.forced, (await lastRun())?.result],
      ['dump', true, 'ok'],
    );
    assert.ok(!w.restoreSql(dumpKey(8)).includes(CANARY));
    const forced = w.newMail();
    assert.deepEqual(recipients(forced), ONE_EACH, 'the 90% urgent alert goes out too (ADR-0012)');
    for (const m of forced) assert.doesNotMatch(m.text, /deleted data/i);
  });

  it('TC-138 at 101% even a pending deletion is skipped and Admins are told; the next night under 100% is forced', async () => {
    const id = await w.addTalent(CANARY);
    await dumpNights(range(1, 7));
    await w.deleteTalent(id, at(7, 14));
    w.newMail();
    const before = w.dumps();
    await ok(8, { egress: 101 });
    assert.equal(w.pgDumpCalls(), 7);
    assert.deepEqual(w.dumps(), before, 'nothing deleted on a skipped night');
    assert.equal((await lastRun())?.kind, 'skipped_quota');
    urgentSkip(w.newMail(), true);
    await ok(9, { egress: 99.9 });
    assert.deepEqual([(await lastRun())?.kind, (await lastRun())?.forced], ['dump', true]);
  });

  it('TC-138 two deletions on one day force one dump; a deletion after that night forces the next', async () => {
    const names = [CANARY, 'Trần Văn Cá Kiếm', 'Ngô Thị Hạt Dẻ'] as const;
    const first = await w.addTalent(names[0]);
    const second = await w.addTalent(names[1]);
    const third = await w.addTalent(names[2]);
    // Only two old dumps, so the forced dump leaves none that predates the two deletions.
    await dumpNights(range(1, 2));
    await w.deleteTalent(first, at(10, 10));
    await w.deleteTalent(second, at(10, 14));
    const calls = w.pgDumpCalls();
    await ok(11, { egress: 95 });
    assert.equal(w.pgDumpCalls(), calls + 1, 'one dump for both deletions');
    assert.deepEqual([(await lastRun())?.kind, (await lastRun())?.forced], ['dump', true]);
    assert.deepEqual(w.dumpKeys(), keys([11]));
    assert.deepEqual(w.dumpsHolding(names[0]), []);
    assert.deepEqual(w.dumpsHolding(names[1]), []);

    // Neither deletion still owes a dump.
    await w.write();
    await ok(12, { egress: 95 });
    assert.equal((await lastRun())?.kind, 'skipped_quota');
    assert.equal(w.pgDumpCalls(), calls + 1);

    await w.deleteTalent(third, at(12, 14));
    await ok(13, { egress: 95 });
    assert.equal(w.pgDumpCalls(), calls + 2);
    assert.deepEqual([(await lastRun())?.kind, (await lastRun())?.forced], ['dump', true]);
    assert.ok(!w.restoreSql(dumpKey(13)).includes(names[2]));
  });
});

describe('TC-151 after a successful post-deletion dump every dump 7 days old or older is deleted (BE-045 AC4)', () => {
  it('TC-151 TC-042 a long skipped stretch, then a deletion: one forced dump remains, without the talent', async () => {
    const id = await w.addTalent(CANARY);
    await dumpNights(range(1, 7));
    const seven = w.dumps();
    for (const n of range(8, 17)) {
      await w.write();
      await ok(n, { egress: 90 + (n % 10) });
      assert.deepEqual(w.dumps(), seven, `night ${n}: skipped, all seven kept`);
      assert.equal((await lastRun())?.kind, 'skipped_quota');
    }
    await w.deleteTalent(id, at(18, 12));
    w.newMail();
    await ok(19, { egress: 95 });
    assert.deepEqual(w.dumpKeys(), keys([19]), 'every dump 7 days old or older is deleted');
    assert.deepEqual(w.dumpsHolding(CANARY), []);
    assert.deepEqual(recipients(w.newMail()), ONE_EACH);
    // (g) A second run of that night: no second dump, record or alert.
    const forcedNight = { dumps: w.dumps(), calls: w.pgDumpCalls(), runs: await w.runs() };
    await ok(19, { egress: 95 });
    assert.deepEqual(
      { dumps: w.dumps(), calls: w.pgDumpCalls(), runs: await w.runs() },
      forcedNight,
    );
    assert.deepEqual(w.newMail(), []);
    // From now on the deletion is no longer pending: the 90% rule applies again.
    for (const n of range(20, 26)) {
      await w.write();
      await ok(n, { egress: 95 });
      assert.deepEqual(w.dumpKeys(), keys([19]), `night ${n}: skipped, nothing deleted`);
      urgentSkip(w.newMail(), false);
    }
    await w.write();
    await ok(27, { egress: 60 });
    assert.deepEqual(w.dumpKeys(), keys([19, 27]), 'the count rule resumes');
  });

  it('TC-151 nightly dumps after a deletion: the last dump holding the talent goes on day 7 + 7', async () => {
    const id = await w.addTalent(CANARY);
    await dumpNights(range(1, 7), 60);
    await w.deleteTalent(id, at(7, 14));
    for (const n of range(8, 16)) {
      if (n !== 11) await w.write();
      await ok(n, { egress: 95 });
      const holding = w.dumpsHolding(CANARY);
      assert.ok(w.dumpKeys().length <= 7, `night ${n}: never more than 7`);
      assert.deepEqual(holding, keys(range(Math.min(n - 6, 8), 7)), `night ${n}`);
      if (n === 11) assert.equal((await lastRun())?.kind, 'copy_unchanged');
      if (n >= 15) assert.equal((await lastRun())?.kind, 'skipped_quota', `night ${n}`);
      else if (n !== 11) assert.equal((await lastRun())?.forced, true, `night ${n}`);
    }
  });

  for (const fault of ['exit', 'empty', 'truncated upload'] as const) {
    it(`TC-151 a failed forced dump (${fault}) deletes nothing and alerts; the next night deletes`, async () => {
      const id = await w.addTalent(CANARY);
      await dumpNights(range(1, 3));
      await w.deleteTalent(id, at(9, 14));
      const before = w.dumps();
      w.newMail();
      if (fault !== 'truncated upload') w.pgDumpMode(fault);
      const r = await backup(10, {
        egress: 95,
        env: fault === 'truncated upload' ? { BACKUP_TEST_UPLOAD_FAULT: 'truncate' } : {},
      });
      assert.notEqual(r.code, 0, 'a failed backup exits non-zero');
      // A half-written object for tonight may exist or not; no earlier dump may be touched.
      assert.deepEqual(
        w.dumps().filter((d) => d.key !== dumpKey(10)),
        before,
      );
      assert.equal((await lastRun())?.result, 'failed');
      const alerts = w.newMail();
      for (const admin of ADMINS)
        assert.ok((recipients(alerts)[admin] ?? 0) >= 1, `failed-backup alert to ${admin}`);
      assert.deepEqual(Object.keys(recipients(alerts)).sort(), [...ADMINS].sort());
      w.pgDumpMode('ok');
      await ok(11, { egress: 95 });
      assert.deepEqual(w.dumpKeys(), keys([11]), 'the pending deletion stayed pending');
      assert.deepEqual(w.dumpsHolding(CANARY), []);
    });
  }

  it('TC-151 a job stopped before the cleanup finishes it on the next run, without a second dump', async () => {
    const id = await w.addTalent(CANARY);
    await dumpNights(range(1, 3));
    const old = w.read(BACKUP_BUCKET, dumpKey(1));
    await w.deleteTalent(id, at(9, 14));
    await ok(10);
    assert.deepEqual(w.dumpKeys(), keys([10]));
    // The state a crash between upload and cleanup leaves behind: an old dump still there.
    w.put(BACKUP_BUCKET, dumpKey(1), old);
    assert.equal(w.dumps()[0]?.sha256, sha256(old));
    const calls = w.pgDumpCalls();
    await ok(10);
    assert.deepEqual(w.dumpKeys(), keys([10]));
    assert.equal(w.pgDumpCalls(), calls);

    // The same leftover when the next run is the following night's (nothing written: a copy).
    w.put(BACKUP_BUCKET, dumpKey(1), old);
    await ok(11);
    assert.deepEqual(w.dumpKeys(), keys([10, 11]));
    assert.equal(w.pgDumpCalls(), calls);
    assert.deepEqual(w.dumpsHolding(CANARY), []);
  });

  it('TC-151 a deletion older than the oldest kept dump is not pending: no dump is deleted by age', async () => {
    const id = await w.addTalent(CANARY);
    await w.deleteTalent(id, '2026-11-30T05:00:00.000Z');
    await dumpNights([1, 2]);
    await w.write();
    await ok(20);
    assert.deepEqual(w.dumpKeys(), keys([1, 2, 20]));
    await w.write();
    await ok(21, { egress: 95 });
    assert.equal((await lastRun())?.kind, 'skipped_quota');
    assert.deepEqual(w.dumpKeys(), keys([1, 2, 20]));
  });
});
