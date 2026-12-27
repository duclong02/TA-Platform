// T-054: every log-based metric has a log line in the code with exactly its jsonPayload.msg, labels
// and value. The lines come from the real code with fake dependencies. backup_run (success) and the
// skipped backup need a database: they are checked in jobs/backup/backup.int-spec.ts.
import { EventEmitter } from 'node:events';
import type { ArgumentsHost } from '@nestjs/common';
import { AuthService } from '../../auth/auth.service.js';
import { TestClock } from '../../clock/clock.js';
import { EmailSendError, EmailSender } from '../../email/email-sender.js';
import { EmailService } from '../../email/email.service.js';
import { runBackup } from '../../jobs/backup/run-backup.js';
import { sendAlert, type JobContext } from '../../jobs/job-context.js';
import { OUTAGE_METRICS, runHourly, type OpsContext } from '../../jobs/ops/run-ops.js';
import { runRestoreTest } from '../../jobs/restore-test/run-restore-test.js';
import { MaintenanceService } from '../../maintenance/maintenance.service.js';
import { FileUnreadableError } from '../../parsing/cv-parser.js';
import { ParseJobService } from '../../parsing/parse-job.service.js';
import { sweepStuckItems } from '../../parsing/parse-sweep.js';
import {
  capturingLogger,
  counted,
  logMetric,
  logMetrics,
  type LogLine,
} from '../../testing/log-metrics.js';
import { CombineService } from '../../uploads/combine/combine.service.js';
import { serviceUnavailable } from '../errors/db-errors.js';
import { ErrorFilter } from '../errors/error.filter.js';
import { requestLogMiddleware } from './request-log.js';

const ID = '0b9c1d3e-1111-4222-8333-444455556666';
const NOW = new Date('2027-03-01T03:00:00Z');
const checked = new Set<string>();

/** Asserts how many of the lines the metric counts, and marks the metric as covered. */
function expectCounted(name: string, lines: readonly LogLine[], n: number): LogLine[] {
  checked.add(name);
  const found = counted(name, lines);
  expect(found).toHaveLength(n);
  return found;
}

class Down extends EmailSender {
  send(): Promise<void> {
    return Promise.reject(new EmailSendError('PROVIDER_ERROR', true, 503));
  }
}

const mail = { subject: 's', html: '<p>h</p>', text: 't' };

function parseJob(opts: { attempt: number; parse: () => Promise<unknown> }) {
  const { logger, lines } = capturingLogger();
  const db = {
    $queryRaw: () =>
      Promise.resolve([
        {
          attempt: opts.attempt,
          cv_file_id: ID,
          processing_started_at: new Date(NOW.getTime() - 42_000),
        },
      ]),
    cvFile: {
      findUniqueOrThrow: () =>
        Promise.resolve({ storageKey: 'cv/x', mimeType: 'application/pdf', sha256: 'ab' }),
    },
    $transaction: (work: (tx: unknown) => Promise<unknown>) =>
      work({ $executeRaw: () => Promise.resolve(1), cvFile: { update: () => Promise.resolve() } }),
  };
  const config = {
    parseStuckTimeoutMs: 300_000,
    parseBudgetBaseMs: 30_000,
    parseBudgetPerPageMs: 6_000,
    parseBudgetMaxMs: 110_000,
    pdfMaxPages: 20,
    pageMaxMegapixels: 40,
  };
  const service = new ParseJobService(
    db as never,
    new TestClock(NOW),
    config as never,
    { get: () => Promise.resolve(Buffer.from('x')) } as never,
    { parse: opts.parse } as never,
    logger,
  );
  return { service, lines };
}

describe('T-054 log-based metrics of the services', () => {
  it('parse outcome, duration since upload and pages read on a finished parse', async () => {
    const { service, lines } = parseJob({
      attempt: 1,
      parse: () =>
        Promise.resolve({
          status: 'PARSED',
          draft: {},
          provenance: {},
          totalPages: 3,
          pagesRead: 3,
        }),
    });
    expect(await service.run(ID)).toBe('parsed');
    expect(expectCounted('parse_outcome', lines, 1)[0]).toMatchObject({ outcome: 'parsed' });
    expect(expectCounted('parse_duration_ms', lines, 1)[0]?.['sinceUploadMs']).toBe(42_000);
    expect(expectCounted('parse_pages_read', lines, 1)[0]?.['pagesRead']).toBe(3);
    expectCounted('parse_retries', lines, 0);
  });

  it('the failure reason is a label of the outcome', async () => {
    const { service, lines } = parseJob({
      attempt: 1,
      parse: () => Promise.reject(new FileUnreadableError('corrupt', null)),
    });
    expect(await service.run(ID)).toBe('failed');
    expect(expectCounted('parse_outcome', lines, 1)[0]).toMatchObject({
      outcome: 'failed',
      reason: 'FILE_UNREADABLE',
    });
  });

  it('a redelivery counts as a queue retry', async () => {
    const { service, lines } = parseJob({
      attempt: 2,
      parse: () => Promise.reject(new Error('boom')),
    });
    expect(await service.run(ID, 1)).toBe('retry');
    expectCounted('parse_retries', lines, 1);
    expectCounted('parse_duration_ms', lines, 0);
  });

  it('an item failed by the stuck rule counts as a FAILED parse, one line each', async () => {
    const { logger, lines } = capturingLogger();
    const stuck = { processing_started_at: new Date(NOW.getTime() - 400_000) };
    const db = { $queryRaw: () => Promise.resolve([stuck, stuck]) };
    expect(await sweepStuckItems(db as never, NOW, 300_000, logger)).toBe(2);
    expect(expectCounted('parse_outcome', lines, 2)[0]).toMatchObject({
      outcome: 'failed',
      reason: 'PARSER_ERROR',
    });
    expect(expectCounted('parse_duration_ms', lines, 2)[0]?.['sinceUploadMs']).toBe(400_000);
  });

  it('photo combine outcome and duration', async () => {
    const { logger, lines } = capturingLogger();
    const tools = { header: () => Promise.reject(new Error('unreadable')) };
    const combine = new CombineService({
      tools: tools as never,
      maxMegapixels: 40,
      slotWaitMs: 1000,
      logger,
    });
    await expect(combine.combine([{ bytes: Buffer.from('x'), ext: 'jpg' }])).rejects.toThrow();
    expect(expectCounted('photo_combine', lines, 1)[0]).toMatchObject({
      outcome: 'UPLOAD_UNREADABLE',
    });
    expectCounted('photo_combine_duration_ms', lines, 1);
  });

  it('email_send_failed from the service and from a job alert, without an address', async () => {
    const app = capturingLogger();
    await expect(
      new EmailService(new Down(), app.logger).send('sign_in', 'a.b@example.test', mail),
    ).rejects.toThrow();
    const job = capturingLogger();
    await sendAlert({ email: new Down(), log: job.logger }, ['c.d@example.test'], mail);
    const lines = [...app.lines, ...job.lines];
    expect(expectCounted('email_send_failed', lines, 2)).toEqual([
      expect.objectContaining({ kind: 'sign_in', reason: 'PROVIDER_ERROR' }),
      expect.objectContaining({ kind: 'system_alert', reason: 'PROVIDER_ERROR' }),
    ]);
    expect(JSON.stringify(lines)).not.toContain('example.test');
  });

  it('every request has its status, for the 5xx rate', () => {
    const { logger, lines } = capturingLogger();
    const res = Object.assign(new EventEmitter(), { statusCode: 502 });
    requestLogMiddleware(logger)({ method: 'GET' } as never, res as never, () => undefined);
    res.emit('finish');
    expect(expectCounted('http_requests', lines, 1)[0]?.['status']).toBe(502);
  });

  it.each([
    ['DATABASE_QUOTA', 'db_quota_suspended'],
    ['DATABASE_UNAVAILABLE', 'db_unavailable'],
  ] as const)('the outage line for %s is %s', (reason, metric) => {
    const { logger, lines } = capturingLogger();
    const res = {
      headersSent: true,
    };
    const host = { getType: () => 'http', switchToHttp: () => ({ getResponse: () => res }) };
    new ErrorFilter(logger).catch(serviceUnavailable(reason), host as unknown as ArgumentsHost);
    expectCounted(metric, lines, 1);
  });

  it('tahub-ops reads exactly metrics that are defined', () => {
    const names = logMetrics().map((m) => m.name);
    for (const metric of OUTAGE_METRICS) expect(names).toContain(metric);
  });

  it.each([
    ['ECONNREFUSED', 'db_unavailable'],
    ['53000', 'db_quota_suspended'],
  ])('#47 the ops job that meets %s is counted by %s too', async (code, metric) => {
    const { logger, lines } = capturingLogger();
    const ctx = {
      config: { opsDbHour: 0, alertLevels: [], neonCuHoursLimit: 1, neonEgressLimitBytes: 1 },
      clock: new TestClock(NOW),
      log: logger,
      store: { read: () => Promise.resolve(undefined), write: () => Promise.resolve() },
      monitoring: { points: () => Promise.resolve([]) },
      readNeon: () => Promise.reject(new Error('not this test')),
      openDatabase: () => Promise.reject(Object.assign(new Error('down'), { code })),
    };
    await runHourly(ctx as unknown as OpsContext);
    expectCounted(metric, lines, 1);
    expect(logMetric(metric).runtimes).toEqual(['service', 'job']);
  });

  it('a sign-in link request over the rate limit', async () => {
    const { logger, lines } = capturingLogger();
    const db = { $transaction: () => Promise.resolve({ outcome: 'rate_limited' }) };
    const nothing = {} as never;
    const auth = new AuthService(
      db as never,
      new TestClock(NOW),
      nothing,
      nothing,
      nothing,
      nothing,
      nothing,
      nothing,
      logger,
    );
    await auth.requestLink('e.f@example.test', null);
    expectCounted('sign_in_link_rate_limited', lines, 1);
  });
});

describe('T-054 storage drift (R1-05)', () => {
  const MIB = 1024 ** 2;
  const GIB = 1024 ** 3;

  /** One daily maintenance where the bucket holds `drift` bytes more than the `recorded` ones. */
  async function maintenance(drift: number, yesterday: number | null, recorded = 100 * MIB) {
    const { logger, lines } = capturingLogger();
    const done = () => Promise.resolve({ count: 0 });
    const db = {
      $queryRaw: () => Promise.resolve([]),
      upload: { updateMany: done },
      session: { deleteMany: done },
      signInLink: { deleteMany: done },
      rateLimitEvent: { deleteMany: done },
      storageDeleteOutbox: { findMany: () => Promise.resolve([]) },
      usageCounter: {
        create: () => Promise.resolve(),
        findFirst: () =>
          Promise.resolve({
            storageDriftBytes: yesterday === null ? null : BigInt(yesterday),
          }),
      },
    };
    const storage = {
      list: (prefix: string) =>
        Promise.resolve(prefix === 'cv/' ? [{ key: 'cv/x', size: recorded + drift }] : []),
    };
    const sizes = {
      cvFilesBytes: () => Promise.resolve(recorded),
      databaseBytes: () => Promise.resolve(1),
      backupsBytes: () => Promise.resolve(1),
    };
    await new MaintenanceService(
      db as never,
      new TestClock(NOW),
      { uploadExpiryH: 24, maintenanceDbHour: 2, parseStuckTimeoutMs: 300_000 } as never,
      storage as never,
      logger,
      sizes as never,
    ).run('full');
    return lines;
  }

  // Decision #48: above max(1 MiB, 0.5% of the recorded bytes) on both days.
  it.each([
    ['1 MiB and a byte of 100 MiB', MIB + 1, MIB + 1, 100 * MIB],
    ['records without files', -2 * MIB, -2 * MIB, 100 * MIB],
    ['6 MiB of 1 GiB', 6 * MIB, 6 * MIB, GIB],
  ])('counts a drift of %s on two days', async (_name, today, yesterday, recorded) => {
    expectCounted('storage_drift', await maintenance(today, yesterday, recorded), 1);
  });

  it.each([
    ['is the first day', 2 * MIB, null, 100 * MIB],
    ['was zero yesterday', 2 * MIB, 0, 100 * MIB],
    ['is gone today', 0, 2 * MIB, 100 * MIB],
    ['is exactly 1 MiB', MIB, MIB, 100 * MIB],
    ['was small yesterday', 2 * MIB, 7, 100 * MIB],
    ['is 5 MiB of 1 GiB (under 0.5%)', 5 * MIB, 5 * MIB, GIB],
  ])('counts nothing when the drift %s', async (_name, today, yesterday, recorded) => {
    expectCounted('storage_drift', await maintenance(today, yesterday, recorded), 0);
  });
});

describe('T-054 log-based metrics of the jobs', () => {
  /** A backup run that reads the given Neon reading and then fails at its first query. */
  async function backupReading(json: string | null) {
    const { logger, lines } = capturingLogger();
    const ctx = {
      config: {},
      clock: new TestClock(NOW),
      log: logger,
      store: { readOps: () => Promise.resolve(json) },
    };
    const db = { query: () => Promise.reject(new Error('down')) };
    await runBackup(ctx as unknown as JobContext, db as never);
    return lines;
  }
  const reading = (ageMs: number) =>
    JSON.stringify({
      readAt: new Date(NOW.getTime() - ageMs).toISOString(),
      dataTransferBytes: 1,
      periodEnd: '2027-04-01T00:00:00Z',
    });

  it.each([
    ['older than 3 hours', reading(3 * 3_600_000 + 1), 'neon_usage_stale'],
    ['missing', null, 'neon_usage_missing'],
    ['unreadable', 'not json', 'neon_usage_missing'],
  ])('R1-01 a Neon reading that is %s is reported', async (_name, json, msg) => {
    const found = expectCounted('neon_usage_stale', await backupReading(json), 1);
    expect(found[0]?.['msg']).toBe(msg);
  });

  it('R1-01 a fresh Neon reading is not', async () => {
    expectCounted('neon_usage_stale', await backupReading(reading(3 * 3_600_000)), 0);
  });

  it('a failed backup is a problem and, once recorded, a run with result failed', async () => {
    const { logger, lines } = capturingLogger();
    let calls = 0;
    const db = {
      // The first query fails; recording the failed run then works.
      query: () =>
        ++calls === 1 ? Promise.reject(new Error('down')) : Promise.resolve({ rows: [] }),
    };
    const ctx = { config: {}, clock: new TestClock(NOW), log: logger };
    expect(await runBackup(ctx as unknown as JobContext, db as never)).toBe(1);
    expectCounted('backup_problem', lines, 1);
    expect(expectCounted('backup_run', lines, 1)[0]).toMatchObject({ result: 'failed' });
  });

  it('a failed restore test', async () => {
    const { logger, lines } = capturingLogger();
    const ctx = {
      clock: new TestClock(NOW),
      log: logger,
      store: { listDumps: () => Promise.resolve([]) },
      // Nothing listens on port 1: recording the result fails after the line is written.
      databaseUrl: 'postgresql://nobody@127.0.0.1:1/none',
    };
    await runRestoreTest(ctx as unknown as JobContext).catch(() => undefined);
    expect(expectCounted('restore_test', lines, 1)[0]).toMatchObject({ result: 'failed' });
  });
});

afterAll(() => {
  // A metric added to the definitions without a case here fails the run.
  const missing = logMetrics()
    .map((m) => m.name)
    .filter((name) => !checked.has(name));
  if (missing.length > 0) throw new Error(`no log line checked for: ${missing.join(', ')}`);
});
