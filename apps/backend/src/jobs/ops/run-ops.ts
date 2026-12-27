// What `tahub-ops` (hourly) and `tahub-ops-refresh` do (T-070; ADR-0012 round 3 and review 3).
// The hourly run reads the database at most once a day: in the first run at or after OPS_DB_HOUR
// of an ICT date that has not had a successful read yet. Everything else it knows comes from the
// ops bucket, so alerts still reach the Admins while the database is suspended.
import type { Clock } from '../../clock/clock.js';
import { billingMonthIct, ictDate } from '../../clock/time-rules.js';
import { classifyDbError, type DbOutageReason } from '../../common/errors/db-errors.js';
import type { JsonLogger } from '../../common/logging/json-logger.js';
import type { EmailSender, RenderedEmail } from '../../email/email-sender.js';
import type { OpsConfig } from '../job-config.js';
import { sendAlert } from '../job-context.js';
import {
  outageAlert,
  quotaAlert,
  slotsAlert,
  sourceAlert,
  workersAlert,
  type Figure,
  type Source,
} from './alerts.js';
import { syncSlots } from './channels.js';
import type { CloudMonitoring } from './cloud-monitoring.js';
import type { NeonReading } from './neon.js';
import type { OpsStore } from './ops-store.js';
import { dueLevel, markSent, parseAlertState, type AlertState } from './quota.js';
import { parseRecipientsFile, storeRecipients, type Recipients } from './recipients.js';
import { SourceError } from './source-error.js';

export interface OpsDatabase {
  activeAdmins(): Promise<string[]>;
  latestSizes(): Promise<{ dbBytes: number; storageBytes: number } | undefined>;
  end(): Promise<void>;
}

export interface OpsContext {
  config: OpsConfig;
  clock: Clock;
  log: JsonLogger;
  store: OpsStore;
  email: EmailSender;
  monitoring: Pick<CloudMonitoring, 'listChannels' | 'updateChannel' | 'points'>;
  readNeon(): Promise<NeonReading>;
  /** Undefined while there is no Cloudflare token or account. */
  workersRequests: ((from: Date, to: Date) => Promise<number>) | undefined;
  /** One connection as `tahub_ops_ro`. */
  openDatabase(): Promise<OpsDatabase>;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Plan T-070: 80% of the Workers Free plan's 100,000 requests a day. */
export const WORKERS_ALERT_REQUESTS = 80_000;
/** Database and file storage (BE-044: warning at 80%), and full. */
const STORAGE_LEVELS = [80, 100];
/** The log-based metrics of the 503 answers (error.filter.ts; defined with T-054). */
export const OUTAGE_METRICS = ['db_quota_suspended', 'db_unavailable'] as const;
/** The run is hourly; two hours also cover the ingestion delay of a log-based metric. */
const OUTAGE_LOOKBACK_MS = 2 * HOUR;
/** An outage with no 503 for this long is over. */
export const OUTAGE_QUIET_MS = DAY;
/**
 * Decision #45: an unreachable database is an outage once db_unavailable was logged in this many
 * distinct minutes within the window; a suspended or full one (db_quota_suspended) at once.
 */
const OUTAGE_START_MINUTES = 3;
const OUTAGE_START_WINDOW_MINUTES = 10;

/** `minutes` are distinct and ascending. */
function sustained(minutes: readonly Date[]): boolean {
  return minutes.some((first, i) => {
    const third = minutes[i + OUTAGE_START_MINUTES - 1];
    return (
      third !== undefined &&
      third.getTime() - first.getTime() < OUTAGE_START_WINDOW_MINUTES * 60_000
    );
  });
}

const errorFields = (e: unknown) => (e instanceof SourceError ? { code: e.code } : { err: e });

function recipientsOf(text: string | undefined): Recipients | null {
  return parseRecipientsFile(text ?? null);
}

/**
 * Brings the channel slots to the cached list. If a newer database read is stored meanwhile, again:
 * the slots follow the file as stored, whichever run wrote it (TC-140 overlap case).
 */
async function followCache(ctx: OpsContext, from: Recipients): Promise<void> {
  let current = from;
  for (let pass = 0; pass < 3; pass++) {
    const { slots, changed } = await syncSlots(ctx.monitoring, current.emails);
    ctx.log.info('alert channels synced', { metric: 'ops_channel_sync', slots, changed });
    const after = recipientsOf((await ctx.store.read('alert-recipients.json'))?.text);
    if (!after || after.readAt.getTime() === current.readAt.getTime()) return;
    current = after;
  }
}

/** The database could not be asked: an outage, not a fault of this job (decision #47). */
class DatabaseOutage extends Error {
  constructor(
    readonly reason: DbOutageReason,
    cause: unknown,
  ) {
    super('database outage', { cause });
  }
}

/** One connection for the Admins and `also`; only what goes wrong here can be a DatabaseOutage. */
async function queryAdmins(
  ctx: OpsContext,
  also?: (db: OpsDatabase) => Promise<void>,
): Promise<string[]> {
  try {
    const db = await ctx.openDatabase();
    try {
      const emails = await db.activeAdmins();
      await also?.(db);
      return emails;
    } finally {
      await db.end();
    }
  } catch (e) {
    const reason = classifyDbError(e);
    throw reason === null ? e : new DatabaseOutage(reason, e);
  }
}

/** Reads the database once and stores the active Admins; `also` runs on the same connection. */
async function readAdmins(
  ctx: OpsContext,
  also?: (db: OpsDatabase) => Promise<void>,
): Promise<Recipients> {
  const readAt = ctx.clock.now();
  const emails = await queryAdmins(ctx, also);
  return storeRecipients(ctx.store, { readAt, emails });
}

/** The line the outage logic counts; its one mail is how the Admins learn of it (#47, #49). */
function logOutage(ctx: OpsContext, { reason }: DatabaseOutage): void {
  const msg = reason === 'DATABASE_QUOTA' ? 'db_quota_suspended' : 'db_unavailable';
  ctx.log.warn(msg, { metric: msg, reason });
}

/** `--mode=refresh`: after a user change. No Neon read, no mail, no alert state. */
export async function runRefresh(ctx: OpsContext): Promise<number> {
  let stored: Recipients;
  try {
    stored = await readAdmins(ctx);
  } catch (e) {
    if (!(e instanceof DatabaseOutage)) throw e;
    // The next daily window of the hourly run reads the Admins again.
    logOutage(ctx, e);
    return 0;
  }
  await followCache(ctx, stored);
  ctx.log.info('alert recipients refreshed', {
    metric: 'ops_refresh',
    admins: stored.emails.length,
  });
  return 0;
}

class HourlyRun {
  private readonly now: Date;
  private state: AlertState = { sent: {} };
  private recipients: string[] = [];
  private failures = 0;

  constructor(private readonly ctx: OpsContext) {
    this.now = ctx.clock.now();
  }

  async run(): Promise<number> {
    this.state = parseAlertState((await this.ctx.store.read('alert-state.json'))?.text ?? null);
    const neon = await this.readNeon();
    await this.databaseWindow();
    await this.syncChannels();
    await this.save();

    const cache = recipientsOf((await this.ctx.store.read('alert-recipients.json'))?.text);
    this.recipients = cache?.emails ?? [];
    if (neon.reading) await this.neonAlerts(neon.reading);
    else await this.sourceFailed('neon', neon.code);
    await this.storageAlerts();
    await this.workers();
    await this.outage(cache?.readAt);
    await this.slotsShortage();
    await this.save();
    this.ctx.log.info('ops run done', { metric: 'ops_run', failures: this.failures });
    return this.failures > 0 ? 1 : 0;
  }

  private async save(): Promise<void> {
    await this.ctx.store.write('alert-state.json', JSON.stringify(this.state));
  }

  private async step(name: string, work: () => Promise<void>): Promise<void> {
    try {
      await work();
    } catch (e) {
      this.failures += 1;
      this.ctx.log.error(`${name} failed`, { metric: `${name}_failed`, ...errorFields(e) });
    }
  }

  private async readNeon(): Promise<{ reading?: NeonReading; code: string }> {
    let reading: NeonReading;
    try {
      reading = await this.ctx.readNeon();
    } catch (e) {
      const code = e instanceof SourceError ? e.code : 'unknown';
      this.ctx.log.error('neon reading failed', { metric: 'neon_usage_failed', code });
      return { code };
    }
    // The backup job reads this file before every dump; a failed reading leaves the last one.
    await this.step('neon_usage_write', async () => {
      await this.ctx.store.write(
        'neon-usage.json',
        JSON.stringify({ readAt: this.now.toISOString(), ...reading }),
      );
    });
    return { reading, code: '' };
  }

  private async databaseWindow(): Promise<void> {
    const today = ictDate(this.ctx.clock);
    const ictHour = new Date(this.now.getTime() + 7 * HOUR).getUTCHours();
    if (ictHour < this.ctx.config.opsDbHour) return;
    if (this.state.lastRecipientRefreshDate === today) return;
    await this.step('recipient_refresh', async () => {
      try {
        await readAdmins(this.ctx, async (db) => {
          this.state.counters = await db.latestSizes();
        });
      } catch (e) {
        if (!(e instanceof DatabaseOutage)) throw e;
        // The date is not remembered, so the next run tries again.
        logOutage(this.ctx, e);
        return;
      }
      this.state.lastRecipientRefreshDate = today;
      this.state.slotSyncPending = true;
    });
  }

  private async syncChannels(): Promise<void> {
    if (!this.state.slotSyncPending) return;
    await this.step('channel_sync', async () => {
      const cache = recipientsOf((await this.ctx.store.read('alert-recipients.json'))?.text);
      if (cache) await followCache(this.ctx, cache);
      this.state.slotSyncPending = false;
    });
  }

  /** True when every Admin was mailed; the caller then remembers it. */
  private async send(mail: RenderedEmail): Promise<boolean> {
    const sent = await sendAlert(this.ctx, this.recipients, mail);
    if (!sent) this.failures += 1;
    return sent;
  }

  private async level(p: {
    figure: Figure;
    used: number;
    limit: number;
    levels: number[];
    scope: string;
    projected?: number;
  }): Promise<void> {
    const due = dueLevel({ ...p, sent: this.state.sent, id: p.figure });
    if (due === undefined) return;
    if (!(await this.send(quotaAlert({ ...p, level: due })))) return;
    markSent(this.state.sent, p.figure, p.levels, due, p.scope);
    await this.save();
  }

  private async once(id: string, scope: string, mail: RenderedEmail): Promise<void> {
    if (this.state.sent[id] === scope) return;
    if (!(await this.send(mail))) return;
    this.state.sent[id] = scope;
    await this.save();
  }

  private async neonAlerts(r: NeonReading): Promise<void> {
    const { config } = this.ctx;
    const levels = [...new Set([...config.alertLevels, 100])];
    const start = Date.parse(r.periodStart);
    // Under a day of data says nothing about a month.
    const elapsed = Math.max(this.now.getTime() - start, DAY);
    const share = Math.max((Date.parse(r.periodEnd) - start) / elapsed, 1);
    for (const [figure, used, limit] of [
      ['neon_egress', r.dataTransferBytes, config.neonEgressLimitBytes],
      ['neon_cu_hours', r.computeTimeSeconds, config.neonCuHoursLimit * 3600],
    ] as const) {
      await this.level({
        figure,
        used,
        limit,
        levels,
        scope: r.periodStart,
        projected: used * share,
      });
    }
  }

  private async storageAlerts(): Promise<void> {
    const sizes = this.state.counters;
    if (!sizes) return;
    const scope = billingMonthIct(this.ctx.clock);
    const { freeDbLimitBytes, freeStorageLimitBytes } = this.ctx.config;
    for (const [figure, used, limit] of [
      ['db_storage', sizes.dbBytes, freeDbLimitBytes],
      ['file_storage', sizes.storageBytes, freeStorageLimitBytes],
    ] as const) {
      await this.level({ figure, used, limit, levels: STORAGE_LEVELS, scope });
    }
  }

  /** A source that cannot be read is told to the Admins once a day, not passed over. */
  private async sourceFailed(source: Source, code: string): Promise<void> {
    await this.once(`source:${source}`, ictDate(this.ctx.clock), sourceAlert(source, code));
  }

  private async workers(): Promise<void> {
    const read = this.ctx.workersRequests;
    if (!read) {
      this.ctx.log.info('cloudflare not configured', { metric: 'cloudflare_not_configured' });
      return;
    }
    // The UTC day of an hour ago: the run just after midnight still sees the whole ended day.
    const day = new Date(this.now.getTime() - HOUR).toISOString().slice(0, 10);
    const from = new Date(`${day}T00:00:00Z`);
    const to = new Date(Math.min(this.now.getTime(), from.getTime() + DAY - 1));
    let requests: number;
    try {
      requests = await read(from, to);
    } catch (e) {
      const code = e instanceof SourceError ? e.code : 'unknown';
      this.ctx.log.error('cloudflare reading failed', { metric: 'workers_usage_failed', code });
      await this.sourceFailed('cloudflare', code);
      return;
    }
    if (requests >= WORKERS_ALERT_REQUESTS)
      await this.once('workers', day, workersAlert(day, requests));
  }

  /** The minutes with a 503 of each kind in the last hours, from the log-based metrics. */
  private async signals(): Promise<Record<(typeof OUTAGE_METRICS)[number], Date[]>> {
    const since = new Date(this.now.getTime() - OUTAGE_LOOKBACK_MS);
    const found = { db_quota_suspended: [] as Date[], db_unavailable: [] as Date[] };
    for (const metric of OUTAGE_METRICS) {
      try {
        found[metric] = await this.ctx.monitoring.points(metric, since, this.now);
      } catch (e) {
        const code = e instanceof SourceError ? e.code : 'unknown';
        // 404: no such metric yet, so nothing has ever been counted on it.
        this.ctx.log.warn('outage metric not read', { metric: 'outage_metric_failed', code });
        if (code !== 'HTTP_404') await this.sourceFailed('monitoring', code);
      }
    }
    return found;
  }

  /**
   * One mail per outage period. A period ends after a quiet day, or, for an unreachable database,
   * when it has been read since. (A used-up quota can still answer reads: a full disk.) While it is
   * open any 503 extends it; a new one starts only by the rule of decision #45.
   */
  private async outage(databaseReadAt: Date | undefined): Promise<void> {
    const found = await this.signals();
    const o = this.state.outage;
    if (o && !o.over) {
      const last = Date.parse(o.lastSignalAt);
      const readSince = !o.quota && databaseReadAt !== undefined && databaseReadAt.getTime() > last;
      if (readSince || this.now.getTime() - last >= OUTAGE_QUIET_MS) o.over = true;
    }
    const open = o && !o.over ? o : undefined;
    // For a new period only what came after the closed one counts.
    const after = open || !o ? 0 : Date.parse(o.lastSignalAt);
    const quota = found.db_quota_suspended.filter((d) => d.getTime() > after);
    const unavailable = found.db_unavailable.filter((d) => d.getTime() > after);
    const newest = Math.max(0, ...[...quota, ...unavailable].map((d) => d.getTime()));
    if (open && newest > Date.parse(open.lastSignalAt)) {
      open.lastSignalAt = new Date(newest).toISOString();
      open.quota ||= quota.length > 0;
    } else if (!open && (quota.length > 0 || sustained(unavailable))) {
      this.state.outage = {
        lastSignalAt: new Date(newest).toISOString(),
        quota: quota.length > 0,
        notified: false,
        over: false,
      };
    }
    const outage = this.state.outage;
    if (outage && !outage.over && !outage.notified) {
      if (await this.send(outageAlert(outage.quota))) outage.notified = true;
    }
  }

  private async slotsShortage(): Promise<void> {
    const SLOTS = 10;
    if (this.recipients.length <= SLOTS) return;
    await this.once(
      'channel_slots',
      billingMonthIct(this.ctx.clock),
      slotsAlert(this.recipients.length, SLOTS),
    );
  }
}

export function runHourly(ctx: OpsContext): Promise<number> {
  return new HourlyRun(ctx).run();
}
