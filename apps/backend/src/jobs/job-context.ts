// What the jobs start with (T-053, T-070). For the backup jobs: settings, the mounted secret file, the clock, the
// database connection as `tahub_backup` (direct URL), the two buckets, mail and the logger.
import pg from 'pg';
import { ConfigError } from '../config/config.js';
import { loadSecrets, type AppSecrets } from '../config/secrets.js';
import { SystemClock, TestClock, type Clock } from '../clock/clock.js';
import { JsonLogger } from '../common/logging/json-logger.js';
import { CaptureEmailSender } from '../email/capture-email-sender.js';
import { EmailSendError, type EmailSender, type RenderedEmail } from '../email/email-sender.js';
import { ResendEmailSender } from '../email/resend-email-sender.js';
import { LocalBackupStore, R2BackupStore, type BackupStore } from './backup-store.js';
import {
  checkJobSecrets,
  loadJobConfig,
  type BaseJobConfig,
  type JobConfig,
} from './job-config.js';

export interface JobContext {
  config: JobConfig;
  databaseUrl: string;
  clock: Clock;
  log: JsonLogger;
  store: BackupStore;
  email: EmailSender;
}

function storeFor(config: JobConfig, secrets: AppSecrets): BackupStore {
  if (config.storageAdapter === 'local') {
    return new LocalBackupStore(config.storageLocalDir, config.backupBucket, config.opsBucket);
  }
  return new R2BackupStore({
    endpoint: config.storageEndpoint,
    backupBucket: config.backupBucket,
    opsBucket: config.opsBucket,
    backup: {
      accessKeyId: secrets.r2AccessKeyId as string,
      secretAccessKey: secrets.r2SecretAccessKey as string,
    },
    ops: {
      accessKeyId: secrets.opsR2AccessKeyId as string,
      secretAccessKey: secrets.opsR2SecretAccessKey as string,
    },
  });
}

export function emailSender(config: BaseJobConfig, secrets: AppSecrets): EmailSender {
  return config.emailAdapter === 'capture'
    ? new CaptureEmailSender({
        from: config.emailFrom,
        ...(config.emailCaptureDir === undefined ? {} : { dir: config.emailCaptureDir }),
      })
    : new ResendEmailSender({
        baseUrl: config.resendBaseUrl,
        apiKey: secrets.resendApiKey as string,
        from: config.emailFrom,
      });
}

export function createJobContext(env = process.env): JobContext {
  const config = loadJobConfig(env);
  const secrets = loadSecrets(config.secretsFile);
  checkJobSecrets(config, secrets);
  return {
    config,
    databaseUrl: secrets.databaseUrl as string,
    clock: config.testNow ? new TestClock(config.testNow) : new SystemClock(),
    log: new JsonLogger(config.logLevel),
    store: storeFor(config, secrets),
    email: emailSender(config, secrets),
  };
}

export async function connect(databaseUrl: string, name: string): Promise<pg.Client> {
  const client = new pg.Client({
    connectionString: databaseUrl,
    application_name: name,
    connectionTimeoutMillis: 30_000,
  });
  // A connection that dies between queries (Neon suspended) fails the next query; without a
  // listener it would end the process instead.
  client.on('error', () => undefined);
  await client.connect();
  return client;
}

/** Resend takes at most 50 addresses a call. */
const BATCH = 50;

/** True when every batch was accepted. Failures are logged as a metric, never with addresses. */
export async function sendAlert(
  ctx: Pick<JobContext, 'email' | 'log'>,
  recipients: readonly string[],
  mail: RenderedEmail,
): Promise<boolean> {
  if (recipients.length === 0) {
    ctx.log.error('no alert recipient', { metric: 'alert_no_recipient' });
    return false;
  }
  let sent = true;
  for (let i = 0; i < recipients.length; i += BATCH) {
    try {
      await ctx.email.send({
        ...mail,
        kind: 'system_alert',
        to: recipients.slice(i, i + BATCH),
      });
    } catch (e) {
      sent = false;
      ctx.log.error('email_send_failed', {
        metric: 'email_send_failed',
        kind: 'system_alert',
        reason: e instanceof EmailSendError ? e.reason : 'PROVIDER_ERROR',
        err: e,
      });
    }
  }
  return sent;
}

/** Runs a job's `main` and turns its result into the exit code; only names are ever printed. */
export function runJobMain(job: string, main: () => Promise<number>): void {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (e: unknown) => {
      process.stderr.write(
        `${JSON.stringify({
          level: 'error',
          msg: `${job} job failed`,
          error: e instanceof Error ? e.name : 'Error',
          ...(e instanceof ConfigError ? { setting: e.setting } : {}),
        })}\n`,
      );
      process.exitCode = 1;
    },
  );
}
