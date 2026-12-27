// The two runs of tahub-ops (T-070; ADR-0012 "how tahub-ops knows its mode") with a real ops store
// on disk and fakes for everything outside: TC-124 (levels, sources), TC-136 (the outage mail),
// TC-140 and TC-150 (h) (when the database is opened, what the refresh run does).
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TestClock } from '../../clock/clock.js';
import { JsonLogger } from '../../common/logging/json-logger.js';
import { CaptureEmailSender, type CapturedEmail } from '../../email/capture-email-sender.js';
import { parseNeonUsage } from '../backup/policy.js';
import { loadOpsConfig } from '../job-config.js';
import type { Channel, ChannelChange } from './cloud-monitoring.js';
import type { NeonReading } from './neon.js';
import { LocalOpsStore } from './ops-store.js';
import { runHourly, runRefresh, type OpsContext } from './run-ops.js';
import { SourceError } from './source-error.js';

const GIB = 1024 ** 3;
const ADMINS = ['admin.one@example.test', 'admin.two@example.test'];

/** ICT hour on day n of December 2026. */
const at = (day: number, hour: number, minute = 0): Date =>
  new Date(Date.UTC(2026, 11, day, hour - 7, minute));

interface World {
  ctx: OpsContext;
  clock: TestClock;
  dir: string;
  logs: string[];
  mail: CaptureEmailSender;
  neon: NeonReading & { error?: string; calls: number };
  db: { emails: string[]; dbBytes: number; storageBytes: number; down: boolean; opened: number };
  channels: Channel[];
  updates: string[];
  channelError: boolean;
  /** Per metric: the minutes it counted something in, or the error reading it. */
  signals: Record<string, Date[] | string | undefined>;
  requests: { value: number | string; asked: [string, string][] };
}

async function world(): Promise<World> {
  const dir = await mkdtemp(join(tmpdir(), 'tahub-run-ops-'));
  const clock = new TestClock(at(10, 9));
  const logs: string[] = [];
  const mail = new CaptureEmailSender({ from: 'TA Talent Hub <no-reply@example.test>' });
  const w = {
    clock,
    dir,
    logs,
    mail,
    neon: {
      dataTransferBytes: 0,
      computeTimeSeconds: 0,
      periodStart: '2026-12-01T00:00:00Z',
      periodEnd: '2027-01-01T00:00:00Z',
      calls: 0,
    } as World['neon'],
    db: { emails: [...ADMINS], dbBytes: 1, storageBytes: 1, down: false, opened: 0 },
    channels: Array.from({ length: 10 }, (_, i) => ({
      name: `projects/p/notificationChannels/${i + 1}`,
      type: 'email',
      displayName: `tahub-admin-${String(i + 1).padStart(2, '0')}`,
      labels: { email_address: 'unused@example.invalid' },
      enabled: false,
    })) as Channel[],
    updates: [] as string[],
    channelError: false,
    signals: {} as World['signals'],
    requests: { value: 0, asked: [] } as World['requests'],
  } as World;
  w.ctx = {
    config: loadOpsConfig({
      APP_ENV: 'ci',
      OPS_BUCKET: 'ci-ops',
      NEON_PROJECT_ID: 'p',
      GCP_PROJECT_ID: 'tahub-ci',
      NEON_EGRESS_LIMIT_BYTES: String(100 * GIB),
      FREE_DB_LIMIT_BYTES: '1000',
      FREE_STORAGE_LIMIT_BYTES: '10000',
    }),
    clock,
    log: new JsonLogger('info', (line) => logs.push(line)),
    store: new LocalOpsStore(dir, 'ci-ops'),
    email: mail,
    readNeon: async () => {
      w.neon.calls += 1;
      if (w.neon.error) throw new SourceError(w.neon.error);
      const { dataTransferBytes, computeTimeSeconds, periodStart, periodEnd } = w.neon;
      return { dataTransferBytes, computeTimeSeconds, periodStart, periodEnd };
    },
    openDatabase: async () => {
      w.db.opened += 1;
      if (w.db.down) throw Object.assign(new Error('canary'), { code: 'ECONNREFUSED' });
      return {
        activeAdmins: async () => [...w.db.emails],
        latestSizes: async () => ({ dbBytes: w.db.dbBytes, storageBytes: w.db.storageBytes }),
        end: async () => undefined,
      };
    },
    monitoring: {
      listChannels: async () => w.channels.map((c) => ({ ...c })),
      updateChannel: async (name: string, _mask: string[], change: ChannelChange) => {
        if (w.channelError) throw new SourceError('HTTP_403');
        w.updates.push(name);
        Object.assign(w.channels.find((c) => c.name === name) as Channel, change);
      },
      points: async (metric: string, since: Date) => {
        const s = w.signals[metric];
        if (typeof s === 'string') throw new SourceError(s);
        return (s ?? []).filter((d) => d >= since);
      },
    },
    workersRequests: async (from, to) => {
      w.requests.asked.push([from.toISOString(), to.toISOString()]);
      if (typeof w.requests.value === 'string') throw new SourceError(w.requests.value);
      return w.requests.value;
    },
  };
  return w;
}

let w: World;
let seen = 0;
beforeEach(async () => {
  w = await world();
  seen = 0;
});
afterEach(() => rm(w.dir, { recursive: true, force: true }));

/** The hourly run at an instant; returns the subjects and texts mailed by it. */
async function hourly(when: Date): Promise<CapturedEmail[]> {
  w.clock.set(when);
  expect(await runHourly(w.ctx)).toBe(0);
  return newMail();
}
function newMail() {
  const out = w.mail.list().slice(seen);
  seen = w.mail.list().length;
  return out;
}
const subjects = (mails: { subject: string }[]) => mails.map((m) => m.subject);
const minutes = (from: Date, ...offsets: number[]): Date[] =>
  offsets.map((n) => new Date(from.getTime() + n * 60_000));
const egress = (percent: number) => (w.neon.dataTransferBytes = Math.round(percent * GIB));
const stored = async (name: 'neon-usage.json' | 'alert-recipients.json' | 'alert-state.json') =>
  JSON.parse((await w.ctx.store.read(name))?.text ?? 'null') as Record<string, unknown>;

describe('tahub-ops --mode=hourly: the database window (TC-140, TC-150 h)', () => {
  it('opens it in the first run at or after 02:00 ICT of a date, and in no other', async () => {
    await hourly(at(10, 1, 59));
    expect(w.db.opened).toBe(0);
    await hourly(at(10, 2));
    expect(w.db.opened).toBe(1);
    await hourly(at(10, 3));
    await hourly(at(10, 23));
    await hourly(at(11, 1));
    expect(w.db.opened).toBe(1);
    await hourly(at(11, 5));
    expect(w.db.opened).toBe(2);
    expect(await stored('alert-state.json')).toMatchObject({
      lastRecipientRefreshDate: '2026-12-11',
    });
  });

  it('retries a window run without a database in the next hour, once per run', async () => {
    w.db.down = true;
    await hourly(at(10, 2));
    expect(w.db.opened).toBe(1);
    expect((await stored('alert-state.json')).lastRecipientRefreshDate).toBeUndefined();
    w.db.down = false;
    await hourly(at(10, 3));
    await hourly(at(10, 4));
    expect(w.db.opened).toBe(2);
    expect(w.logs.join()).not.toContain('canary');
  });

  // Decision #47: an outage is mailed once by the outage logic, so it does not fail the job too.
  const fail = (code: string) => () => Promise.reject(Object.assign(new Error('canary'), { code }));
  const database = (over: Partial<Awaited<ReturnType<OpsContext['openDatabase']>>>) => () =>
    Promise.resolve({
      activeAdmins: () => Promise.resolve([...ADMINS]),
      latestSizes: () => Promise.resolve(undefined),
      end: () => Promise.resolve(),
      ...over,
    });

  it.each([
    ['refuses the connection', 'db_unavailable', () => fail('ECONNREFUSED')],
    ['drops a query', 'db_unavailable', () => database({ activeAdmins: fail('57P01') })],
    ['has used up its quota', 'db_quota_suspended', () => fail('53000')],
  ])('a database that %s is logged as %s and does not fail the run', async (_name, msg, open) => {
    w.ctx.openDatabase = open();
    await hourly(at(10, 2));
    expect(w.logs.filter((l) => l.includes(`"msg":"${msg}"`))).toHaveLength(1);
    expect(w.logs.join()).not.toContain('recipient_refresh_failed');
    expect(w.logs.join()).not.toContain('canary');
    expect((await stored('alert-state.json')).lastRecipientRefreshDate).toBeUndefined();
  });

  it('any other database error still fails the run', async () => {
    w.ctx.openDatabase = database({ latestSizes: fail('42501') });
    w.clock.set(at(10, 2));
    expect(await runHourly(w.ctx)).toBe(1);
    expect(w.logs.join()).toContain('recipient_refresh_failed');
    expect(w.logs.join()).not.toContain('db_unavailable');
  });

  it('a network error of the ops bucket is not taken for the database', async () => {
    const write = w.ctx.store.write.bind(w.ctx.store);
    w.ctx.store.write = (name, text) =>
      name === 'alert-recipients.json' ? fail('ECONNREFUSED')() : write(name, text);
    w.clock.set(at(10, 2));
    expect(await runHourly(w.ctx)).toBe(1);
    expect(w.logs.join()).toContain('recipient_refresh_failed');
    expect(w.logs.join()).not.toContain('db_unavailable');
  });

  it('another step that fails during a database outage still fails the run', async () => {
    w.db.down = true;
    w.signals.db_quota_suspended = [at(10, 1, 30)];
    await w.ctx.store.write(
      'alert-recipients.json',
      JSON.stringify({ readAt: at(9, 2).toISOString(), emails: ADMINS }),
    );
    w.mail.failNextSends(1);
    w.clock.set(at(10, 2));
    expect(await runHourly(w.ctx)).toBe(1);
  });

  it('a channel update that fails is retried from the cache, without the database', async () => {
    w.channelError = true;
    w.clock.set(at(10, 2));
    expect(await runHourly(w.ctx)).toBe(1);
    w.channelError = false;
    await hourly(at(10, 3));
    expect(w.db.opened).toBe(1);
    expect(w.channels.filter((c) => c.enabled)).toHaveLength(2);
    const calls = w.updates.length;
    await hourly(at(10, 4));
    expect(w.updates).toHaveLength(calls);
  });
});

describe('tahub-ops --mode=refresh (TC-140, TC-150 h)', () => {
  it('reads the database once, writes the cache and the slots, and nothing else', async () => {
    egress(99);
    w.signals.db_unavailable = minutes(at(10, 9), -2, -1, 0);
    expect(await runRefresh(w.ctx)).toBe(0);
    expect(w.db.opened).toBe(1);
    expect(await stored('alert-recipients.json')).toEqual({
      readAt: at(10, 9).toISOString(),
      emails: ADMINS,
    });
    expect(w.channels.filter((c) => c.enabled).map((c) => c.labels?.email_address)).toEqual(ADMINS);
    expect(w.neon.calls).toBe(0);
    expect(w.requests.asked).toEqual([]);
    expect(newMail()).toEqual([]);
    expect(await w.ctx.store.read('alert-state.json')).toBeNull();
    expect(await w.ctx.store.read('neon-usage.json')).toBeNull();
  });

  // Decision #49: as in the hourly run, the outage has its own mail and does not fail the job.
  it.each([
    ['ECONNREFUSED', 'db_unavailable'],
    ['53000', 'db_quota_suspended'],
  ])('a database answering %s is logged as %s; the cache stays', async (code, msg) => {
    await runRefresh(w.ctx);
    const updates = w.updates.length;
    w.ctx.openDatabase = () => Promise.reject(Object.assign(new Error('canary'), { code }));
    expect(await runRefresh(w.ctx)).toBe(0);
    expect(w.logs.filter((l) => l.includes(`"msg":"${msg}"`))).toHaveLength(1);
    expect(w.logs.join()).not.toContain('canary');
    expect((await stored('alert-recipients.json')).emails).toEqual(ADMINS);
    expect(w.updates).toHaveLength(updates);
  });

  it('any other database error still fails the refresh', async () => {
    w.ctx.openDatabase = () =>
      Promise.reject(Object.assign(new Error('denied'), { code: '42501' }));
    await expect(runRefresh(w.ctx)).rejects.toThrow('denied');
  });

  it('slots follow the file as stored, not an older read of this run', async () => {
    await w.ctx.store.write(
      'alert-recipients.json',
      JSON.stringify({ readAt: at(10, 10).toISOString(), emails: ['newer@example.test'] }),
    );
    await runRefresh(w.ctx);
    expect(w.channels.filter((c) => c.enabled).map((c) => c.labels?.email_address)).toEqual([
      'newer@example.test',
    ]);
  });

  it('syncs again when a newer read is stored while it updates the slots', async () => {
    const update = w.ctx.monitoring.updateChannel;
    let interrupted = false;
    w.ctx.monitoring.updateChannel = async (...args) => {
      if (!interrupted) {
        interrupted = true;
        await w.ctx.store.write(
          'alert-recipients.json',
          JSON.stringify({ readAt: at(10, 10).toISOString(), emails: ['newer@example.test'] }),
        );
      }
      await update(...args);
    };
    await runRefresh(w.ctx);
    expect(w.channels.filter((c) => c.enabled).map((c) => c.labels?.email_address)).toEqual([
      'newer@example.test',
    ]);
  });
});

describe('TC-124 quota alerts', () => {
  it('writes the Neon reading for the backup job', async () => {
    egress(42);
    w.neon.computeTimeSeconds = 25_200;
    await hourly(at(10, 9));
    expect(await stored('neon-usage.json')).toEqual({
      readAt: at(10, 9).toISOString(),
      dataTransferBytes: 42 * GIB,
      computeTimeSeconds: 25_200,
      periodStart: '2026-12-01T00:00:00Z',
      periodEnd: '2027-01-01T00:00:00Z',
    });
    // The backup job's 90% guard reads this very file (backup/policy.ts).
    expect(parseNeonUsage((await w.ctx.store.read('neon-usage.json'))?.text ?? null)).toEqual({
      readAt: at(10, 9),
      dataTransferBytes: 42 * GIB,
      periodEnd: new Date('2027-01-01T00:00:00Z'),
    });
  });

  it('mails 70%, 90% and 100% once each, with figures, limit and projection', async () => {
    egress(70);
    const [first] = await hourly(at(16, 9));
    expect(first?.to).toEqual(ADMINS);
    expect(first?.text).toContain('70.0%');
    expect(first?.text).toContain('70.00 GB');
    expect(first?.text).toContain('100.00 GB');
    // 70 GB after 15 days and 2 hours of 31 days.
    expect(first?.text).toContain('143.87 GB');
    expect(await hourly(at(16, 10))).toEqual([]);
    egress(90);
    expect((await hourly(at(16, 11)))[0]?.text).toContain('90.0%');
    egress(100);
    expect((await hourly(at(16, 12)))[0]?.text).toContain('100.0%');
    expect(await hourly(at(16, 13))).toEqual([]);
  });

  it('mails compute hours apart from egress', async () => {
    egress(75);
    w.neon.computeTimeSeconds = 71 * 3600;
    const mails = await hourly(at(10, 9));
    expect(mails).toHaveLength(2);
    expect(mails[1]?.text).toContain('71.0 h');
  });

  it('a mail that could not be sent is sent by the next run', async () => {
    await runRefresh(w.ctx);
    egress(70);
    w.mail.failNextSends(1);
    w.clock.set(at(10, 9));
    expect(await runHourly(w.ctx)).toBe(1);
    expect(await hourly(at(10, 10))).toHaveLength(1);
  });

  it('mails 80% database and file storage from usage_counters, once a month', async () => {
    w.db.dbBytes = 799;
    expect(await hourly(at(10, 2))).toEqual([]);
    w.db.dbBytes = 800;
    w.db.storageBytes = 8000;
    expect(await hourly(at(11, 2))).toHaveLength(2);
    expect(await hourly(at(12, 2))).toEqual([]);
    expect(await hourly(new Date('2027-01-02T03:00:00Z'))).toHaveLength(2);
  });

  it('reports a Neon reading that fails, once a day, and keeps the last good one', async () => {
    await hourly(at(10, 9));
    const good = await stored('neon-usage.json');
    w.neon.error = 'HTTP_500';
    const [mail] = await hourly(at(10, 10));
    expect(mail?.text).toContain('HTTP_500');
    expect(await hourly(at(10, 11))).toEqual([]);
    expect(await hourly(at(11, 10))).toHaveLength(1);
    expect(await stored('neon-usage.json')).toEqual(good);
  });

  it('mails at 80,000 Workers requests of the UTC day, and counts the whole day at its end', async () => {
    w.requests.value = 79_999;
    expect(await hourly(at(10, 16))).toEqual([]);
    expect(w.requests.asked.at(-1)).toEqual([
      '2026-12-10T00:00:00.000Z',
      '2026-12-10T09:00:00.000Z',
    ]);
    w.requests.value = 80_000;
    // 00:00 UTC: the last hour of the ended day has not been looked at yet.
    const [mail] = await hourly(new Date('2026-12-11T00:00:00Z'));
    expect(w.requests.asked.at(-1)).toEqual([
      '2026-12-10T00:00:00.000Z',
      '2026-12-10T23:59:59.999Z',
    ]);
    expect(mail?.text).toContain('80000');
    expect(await hourly(new Date('2026-12-11T00:30:00Z'))).toEqual([]);
  });

  it('without a Cloudflare token checks nothing and mails nothing', async () => {
    w.ctx.workersRequests = undefined;
    expect(await hourly(at(10, 9))).toEqual([]);
    expect(w.logs.join()).toContain('cloudflare_not_configured');
  });

  it('reports a failing Cloudflare reading once a day', async () => {
    w.requests.value = 'graphql';
    expect(await hourly(at(10, 9))).toHaveLength(1);
    expect(await hourly(at(10, 10))).toEqual([]);
  });

  it('asks for more slots when there are over ten Admins, once a month (TC-140)', async () => {
    w.db.emails = Array.from({ length: 11 }, (_, i) => `a${i}@example.test`);
    await runRefresh(w.ctx);
    expect(newMail()).toEqual([]);
    const [mail] = await hourly(at(10, 9));
    expect(mail?.text).toContain('11');
    expect(await hourly(at(20, 9))).toEqual([]);
  });
});

describe('TC-136 the outage mail', () => {
  beforeEach(async () => {
    await hourly(at(10, 2));
  });

  it('one mail per outage from the cached recipients, without the database', async () => {
    w.db.down = true;
    w.signals.db_quota_suspended = [at(10, 9, 30)];
    const mails = await hourly(at(10, 10));
    expect(subjects(mails)).toHaveLength(1);
    expect(mails[0]?.to).toEqual(ADMINS);
    w.signals.db_quota_suspended = [at(10, 10, 45)];
    expect(await hourly(at(10, 11))).toEqual([]);
    // Quiet for 3 hours, then again: the same outage.
    w.signals.db_quota_suspended = [at(10, 14)];
    expect(await hourly(at(10, 15))).toEqual([]);
    expect(w.db.opened).toBe(1);
  });

  it('a new outage after 24 hours of quiet is mailed again', async () => {
    w.signals.db_quota_suspended = [at(10, 9)];
    await hourly(at(10, 10));
    delete w.signals.db_quota_suspended;
    await hourly(at(11, 10));
    w.signals.db_quota_suspended = [at(11, 11)];
    expect(await hourly(at(11, 12))).toHaveLength(1);
  });

  it('an unreachable database that was read again since closes the outage', async () => {
    w.signals.db_unavailable = minutes(at(10, 9), -2, -1, 0);
    expect(await hourly(at(10, 10))).toHaveLength(1);
    w.clock.set(at(10, 10, 30));
    await runRefresh(w.ctx);
    expect(await hourly(at(10, 11))).toEqual([]);
    w.signals.db_unavailable = minutes(at(10, 11, 30), -2, -1, 0);
    expect(await hourly(at(10, 12))).toHaveLength(1);
  });

  it('a read does not close a quota outage (a full disk still answers reads)', async () => {
    w.signals.db_quota_suspended = [at(10, 9)];
    await hourly(at(10, 10));
    w.clock.set(at(10, 10, 30));
    await runRefresh(w.ctx);
    w.signals.db_quota_suspended = [at(10, 11, 30)];
    expect(await hourly(at(10, 12))).toEqual([]);
  });

  it('a metric that does not exist yet is no outage; another failure is reported', async () => {
    w.signals.db_unavailable = 'HTTP_404';
    w.signals.db_quota_suspended = 'HTTP_404';
    expect(await hourly(at(10, 10))).toEqual([]);
    w.signals.db_unavailable = 'HTTP_403';
    expect(await hourly(at(10, 11))).toHaveLength(1);
    expect(await hourly(at(10, 12))).toEqual([]);
  });

  // Decision #45: an unreachable database is an outage from the third distinct minute within ten.
  it.each([
    ['a single 503', [0]],
    ['two minutes', [0, 1]],
    ['three minutes over more than ten', [0, 5, 10]],
  ])('%s of db_unavailable mails nothing', async (_name, offsets) => {
    w.signals.db_unavailable = minutes(at(10, 9), ...offsets);
    expect(await hourly(at(10, 10))).toEqual([]);
    expect(await hourly(at(10, 11))).toEqual([]);
  });

  it.each([
    ['in a row', [0, 1, 2]],
    ['spread over ten', [0, 5, 9]],
    ['after stray ones', [-40, 0, 3, 6]],
  ])('three minutes of db_unavailable %s within ten mail once', async (_name, offsets) => {
    w.signals.db_unavailable = minutes(at(10, 9), ...offsets);
    expect(await hourly(at(10, 10))).toHaveLength(1);
    expect(await hourly(at(10, 10, 30))).toEqual([]);
  });

  it('a single db_quota_suspended starts it at once', async () => {
    w.signals.db_quota_suspended = [at(10, 9)];
    expect(await hourly(at(10, 10))).toHaveLength(1);
  });

  it('after an outage is closed, one more 503 does not start another', async () => {
    w.signals.db_unavailable = minutes(at(10, 9), 0, 1, 2);
    expect(await hourly(at(10, 10))).toHaveLength(1);
    w.clock.set(at(10, 10, 15));
    await runRefresh(w.ctx);
    // The old cluster is still within what a run looks back on.
    w.signals.db_unavailable = [...minutes(at(10, 9), 0, 1, 2), at(10, 10, 40)];
    expect(await hourly(at(10, 10, 50))).toEqual([]);
    expect(await hourly(at(10, 11))).toEqual([]);
  });

  it('while an outage is open, single 503s keep it open', async () => {
    w.signals.db_unavailable = minutes(at(10, 9), 0, 1, 2);
    expect(await hourly(at(10, 10))).toHaveLength(1);
    // Without them the outage would end a day after the cluster.
    w.signals.db_unavailable = [at(10, 23)];
    expect(await hourly(at(11, 0))).toEqual([]);
    // 27 hours after the cluster, 13 after the single one: a second cluster is the same outage.
    w.db.down = true; // or the morning's read would end it
    w.signals.db_unavailable = minutes(at(11, 11, 30), 0, 1, 2);
    expect(await hourly(at(11, 12))).toEqual([]);
  });

  it('carries no personal data and no address', async () => {
    w.signals.db_unavailable = minutes(at(10, 9), -2, -1, 0);
    const [mail] = await hourly(at(10, 10));
    expect(mail?.text).not.toContain('@example.test');
  });
});
