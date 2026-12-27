// T-048 (written red, before T-070): Neon quota alerts from tahub-ops (ADR-0012 rounds 2 and 3).
// TC-124 (BE-044 AC2, Q-047, Q-049): 70% and 90% of egress and CU-hours, database storage at 80%,
// one mail per level and period to each active Admin and nobody else; the hourly run touches the
// database only in its daily window; the two modes; no mode = exit 2.
// NOT covered here: the outage mail (TC-136), channel sync and rights (TC-140, TC-150), and the
// read-only database role (TC-148/149): T-070 and T-054.
import assert from 'node:assert/strict';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import {
  ADMINS,
  EGRESS_LIMIT,
  ONE_EACH,
  OPS_BUCKET,
  OTHERS,
  UNREACHABLE_DB,
  World,
  at,
  createTemplate,
  dropDatabase,
  recipients,
  url,
  type Mail,
} from './harness.ts';
import { runJob, type JobRun } from './job-contract.ts';

const CU_LIMIT = 100;
const DB_LIMIT = 1_000_000_000;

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

const opsEnv = (now: string, databaseUrl = url(w.database)): Record<string, string> => ({
  ...w.env('ops', now, databaseUrl),
  OPS_DB_HOUR: '2',
  NEON_API_BASE_URL: `${w.stubs.url}/neon/api/v2`,
  NEON_PROJECT_ID: 'tahub-ci',
  NEON_EGRESS_LIMIT_BYTES: String(EGRESS_LIMIT),
  NEON_CU_HOURS_LIMIT: String(CU_LIMIT),
  FREE_DB_LIMIT_BYTES: String(DB_LIMIT),
  FREE_STORAGE_LIMIT_BYTES: String(10 * DB_LIMIT),
  GCP_PROJECT_ID: 'tahub-ci',
  MONITORING_API_BASE_URL: w.stubs.url,
  METADATA_BASE_URL: w.stubs.url,
  CLOUDFLARE_API_BASE_URL: `${w.stubs.url}/client/v4`,
  CLOUDFLARE_ACCOUNT_ID: '0'.repeat(32),
});

async function ops(mode: string, now: string, databaseUrl?: string): Promise<JobRun> {
  const r = await runJob('ops', opsEnv(now, databaseUrl), [`--mode=${mode}`]);
  assert.equal(r.code, 0, `ops --mode=${mode} exit ${r.code}\n${r.stdout}\n${r.stderr}`);
  return r;
}

/** Sets the Neon reading (percent of the limits) and runs the hourly job. */
async function hourly(
  now: string,
  egress: number,
  cuHours = 10,
  databaseUrl?: string,
): Promise<Mail[]> {
  w.stubs.neon.dataTransferBytes = Math.round((egress / 100) * EGRESS_LIMIT);
  w.stubs.neon.computeTimeSeconds = Math.round((cuHours / 100) * CU_LIMIT * 3600);
  await ops('hourly', now, databaseUrl);
  return w.newMail();
}

/** The first run at or after 02:00 ICT fills the recipient cache from the database. */
async function primeRecipients(): Promise<void> {
  assert.deepEqual(await hourly(at(10, 2), 10), []);
}

const neonCalls = (): number => w.stubs.calls.filter((c) => c.path.startsWith('/neon/')).length;

const cached = (): string[] =>
  (
    JSON.parse(w.read(OPS_BUCKET, 'ops/alert-recipients.json').toString('utf8')) as {
      emails: string[];
    }
  ).emails.sort();

function alert(mails: Mail[], percent: number): void {
  assert.deepEqual(recipients(mails), ONE_EACH, 'one mail to each active Admin, to nobody else');
  for (const m of mails) {
    assert.ok(m.text.includes(String(percent)), `the mail carries the figure ${percent}`);
    for (const [name] of OTHERS) assert.ok(!m.text.includes(name), 'no personal data');
    assert.ok(!m.text.includes('@example.test'), 'no addresses in the text');
  }
}

describe('TC-124 Neon quota alerts to every active Admin (BE-044 AC2)', () => {
  it('TC-124 the hourly run writes the Neon reading for the backup job', async () => {
    await primeRecipients();
    await hourly(at(10, 9), 42, 7);
    const usage = JSON.parse(w.read(OPS_BUCKET, 'ops/neon-usage.json').toString('utf8')) as object;
    assert.partialDeepStrictEqual(usage, {
      dataTransferBytes: 42_000_000_000,
      computeTimeSeconds: 25_200,
      periodStart: '2026-12-01T00:00:00Z',
      periodEnd: '2027-01-01T00:00:00Z',
    });
    assert.ok(
      w.stubs.calls.some(
        (c) => c.path.startsWith('/neon/') && c.authorization.startsWith('Bearer '),
      ),
      'read with the project key',
    );
  });

  it('TC-124 69.9% nothing; 70% once per metric; 90% once more; again in the next period', async () => {
    await primeRecipients();
    assert.deepEqual(await hourly(at(10, 9), 69.9, 69.9), []);
    alert(await hourly(at(10, 10), 70, 69.9), 70);
    alert(await hourly(at(10, 11), 70, 70), 70);
    assert.deepEqual(await hourly(at(10, 12), 71, 71), [], 'not repeated in the same period');
    alert(await hourly(at(10, 13), 90, 71), 90);
    assert.deepEqual(await hourly(at(10, 14), 91, 71), []);
    w.stubs.neon.periodStart = '2027-01-01T00:00:00Z';
    w.stubs.neon.periodEnd = '2027-02-01T00:00:00Z';
    alert(await hourly('2027-01-02T03:00:00.000Z', 70), 70);
  });

  it('TC-124 database storage: nothing at 79.9%, one mail at 80% (daily window)', async () => {
    const measure = (n: number, share: number) =>
      w.db.query(
        `INSERT INTO usage_counters (measured_at, db_bytes, storage_bytes, incoming_bytes)
         VALUES ($1, $2, 1000, 0)`,
        [at(n, 1), Math.round(share * DB_LIMIT)],
      );
    await measure(10, 0.799);
    assert.deepEqual(await hourly(at(10, 2), 10), []);
    await measure(11, 0.8);
    alert(await hourly(at(11, 2), 10), 80);
  });

  it('TC-124 a failing Neon reading is reported to the Admins, not silence', async () => {
    await primeRecipients();
    w.stubs.neon.status = 500;
    await runJob('ops', opsEnv(at(10, 9)), ['--mode=hourly']);
    const mails = w.newMail();
    for (const admin of ADMINS)
      assert.ok((recipients(mails)[admin] ?? 0) >= 1, `alert to ${admin}`);
    assert.deepEqual(Object.keys(recipients(mails)).sort(), [...ADMINS].sort());
  });

  it('TC-124 the hourly run opens the database only in its daily window', async () => {
    // Before 02:00 ICT: no database, but the Neon reading still happens.
    assert.deepEqual(await hourly(at(10, 1), 10, 10, UNREACHABLE_DB), []);
    assert.equal(neonCalls(), 1);
    await primeRecipients();
    // After the day's refresh: no database again; alerts use the cached recipients.
    alert(await hourly(at(10, 3), 70, 10, UNREACHABLE_DB), 70);
  });

  it('TC-124 refresh mode caches the active Admins only, reads no Neon API and sends nothing', async () => {
    await ops('refresh', at(10, 15));
    assert.deepEqual(cached(), [...ADMINS].sort());
    assert.equal(neonCalls(), 0);
    assert.deepEqual(w.newMail(), []);
    await w.db.query(`UPDATE users SET status = 'deactivated' WHERE email = $1`, [ADMINS[0]]);
    await ops('refresh', at(10, 16));
    assert.deepEqual(cached(), ADMINS.slice(1).sort());
  });

  for (const args of [[], ['--mode=daily']]) {
    it(`TC-124 ${args[0] ?? 'no --mode'}: exit 2 and nothing done`, async () => {
      const r = await runJob('ops', opsEnv(at(10, 9)), args);
      assert.equal(r.code, 2, `${r.stdout}\n${r.stderr}`);
      assert.equal(w.stubs.calls.length, 0);
      assert.deepEqual(w.opsKeys(), []);
      assert.deepEqual(w.newMail(), []);
    });
  }
});
