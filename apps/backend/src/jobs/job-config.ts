// Configuration of the Cloud Run jobs `tahub-backup` and `tahub-restore-test` (T-053, ADR-0012
// round 3). The jobs serve no requests, so they read their own few settings and not the services'
// AppConfig. Errors name the setting and never print its value.
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  APP_ENVS,
  ConfigError,
  EMAIL_ADAPTERS,
  LOG_LEVELS,
  STORAGE_ADAPTERS,
  type AppEnv,
  type EmailAdapter,
  type Env,
  type LogLevel,
  type StorageAdapter,
} from '../config/config.js';
import type { AppSecrets } from '../config/secrets.js';

export interface JobConfig {
  appEnv: AppEnv;
  enableTestHooks: boolean;
  logLevel: LogLevel;
  secretsFile: string | undefined;
  storageAdapter: StorageAdapter;
  /** r2 only: `https://<account>.r2.cloudflarestorage.com` unless STORAGE_ENDPOINT is set. */
  storageEndpoint: string;
  storageLocalDir: string;
  backupBucket: string;
  opsBucket: string;
  emailAdapter: EmailAdapter;
  emailFrom: string;
  emailCaptureDir: string | undefined;
  resendBaseUrl: string;
  neonEgressLimitBytes: number;
  /** ICT date the backup run acts as (staging retention check). */
  dateOverride: string | undefined;
  /** Test hooks (TEST_PLAN §11.3 item 12), only with ENABLE_TEST_HOOKS. */
  testNow: Date | undefined;
  pgDumpBin: string | undefined;
  uploadFault: 'truncate' | undefined;
  restoreScratchAdminUrl: string | undefined;
}

const HOOK_SETTINGS = [
  'TEST_NOW',
  'PG_DUMP_BIN',
  'BACKUP_TEST_UPLOAD_FAULT',
  'RESTORE_SCRATCH_ADMIN_URL',
] as const;

function raw(env: Env, key: string): string | undefined {
  const v = env[key];
  return v === undefined || v.trim() === '' ? undefined : v.trim();
}

function oneOf<T extends string>(env: Env, key: string, allowed: readonly T[], fallback: T): T {
  const v = raw(env, key);
  if (v === undefined) return fallback;
  if (!(allowed as readonly string[]).includes(v))
    throw new ConfigError(key, `must be one of ${allowed.join(', ')}`);
  return v as T;
}

function required(env: Env, key: string): string {
  const v = raw(env, key);
  if (v === undefined) throw new ConfigError(key, 'is required');
  return v;
}

function bucket(env: Env, key: string): string {
  const v = required(env, key);
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(v))
    throw new ConfigError(key, 'must be a bucket name (3-63 of a-z, 0-9, -)');
  return v;
}

function isoDate(value: string): boolean {
  const t = Date.parse(value);
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(t) &&
    new Date(t).toISOString().startsWith(value)
  );
}

export function loadJobConfig(env: Env = process.env): JobConfig {
  const appEnv = required(env, 'APP_ENV') as AppEnv;
  if (!APP_ENVS.includes(appEnv))
    throw new ConfigError('APP_ENV', `must be one of ${APP_ENVS.join(', ')}`);
  const isProtected = appEnv === 'staging' || appEnv === 'production';

  const hooks = raw(env, 'ENABLE_TEST_HOOKS') ?? 'false';
  if (hooks !== 'true' && hooks !== 'false')
    throw new ConfigError('ENABLE_TEST_HOOKS', 'must be true or false');
  const enableTestHooks = hooks === 'true';
  if (isProtected && enableTestHooks)
    throw new ConfigError('ENABLE_TEST_HOOKS', `must not be true when APP_ENV is ${appEnv}`);
  for (const key of HOOK_SETTINGS) {
    if (raw(env, key) !== undefined && !enableTestHooks)
      throw new ConfigError(key, `is a test hook and needs ENABLE_TEST_HOOKS=true (${appEnv})`);
  }

  const testNowText = raw(env, 'TEST_NOW');
  const testNow = testNowText === undefined ? undefined : new Date(testNowText);
  if (testNow !== undefined && Number.isNaN(testNow.getTime()))
    throw new ConfigError('TEST_NOW', 'must be an ISO date and time');
  const fault = raw(env, 'BACKUP_TEST_UPLOAD_FAULT');
  if (fault !== undefined && fault !== 'truncate')
    throw new ConfigError('BACKUP_TEST_UPLOAD_FAULT', 'must be truncate');

  // Only an execution with overrides can set it (roles/run.jobsExecutorWithOverrides, which only
  // the CTO's staging identity holds). A wrong date could delete dumps, so production refuses it.
  const dateOverride = raw(env, 'BACKUP_DATE_OVERRIDE');
  if (dateOverride !== undefined && appEnv === 'production')
    throw new ConfigError('BACKUP_DATE_OVERRIDE', 'must not be set when APP_ENV is production');
  if (dateOverride !== undefined && !isoDate(dateOverride))
    throw new ConfigError('BACKUP_DATE_OVERRIDE', 'must be a date, YYYY-MM-DD');

  const storageAdapter = oneOf(
    env,
    'STORAGE_ADAPTER',
    STORAGE_ADAPTERS,
    isProtected ? 'r2' : 'local',
  );
  const emailAdapter = oneOf(
    env,
    'EMAIL_ADAPTER',
    EMAIL_ADAPTERS,
    isProtected ? 'resend' : 'capture',
  );
  if (isProtected && storageAdapter === 'local')
    throw new ConfigError('STORAGE_ADAPTER', `local must not be used when APP_ENV is ${appEnv}`);
  if (isProtected && emailAdapter === 'capture')
    throw new ConfigError('EMAIL_ADAPTER', `capture must not be used when APP_ENV is ${appEnv}`);

  let storageEndpoint = raw(env, 'STORAGE_ENDPOINT')?.replace(/\/+$/, '') ?? '';
  if (storageAdapter === 'r2' && storageEndpoint === '') {
    const account = required(env, 'R2_ACCOUNT_ID');
    if (!/^[0-9a-f]{32}$/.test(account))
      throw new ConfigError('R2_ACCOUNT_ID', 'must be 32 lower-case hex characters');
    storageEndpoint = `https://${account}.r2.cloudflarestorage.com`;
  }

  const secretsFile = raw(env, 'SECRETS_FILE');
  if (isProtected && secretsFile === undefined)
    throw new ConfigError('SECRETS_FILE', `is required when APP_ENV is ${appEnv}`);
  const emailFrom = isProtected
    ? required(env, 'EMAIL_FROM')
    : (raw(env, 'EMAIL_FROM') ?? 'TA Talent Hub <no-reply@example.test>');

  const limit = raw(env, 'NEON_EGRESS_LIMIT_BYTES') ?? String(5 * 1024 ** 3);
  if (!/^\d+$/.test(limit) || !Number.isSafeInteger(Number(limit)) || Number(limit) < 1)
    throw new ConfigError('NEON_EGRESS_LIMIT_BYTES', 'must be a whole number of bytes');

  return {
    appEnv,
    enableTestHooks,
    logLevel: oneOf(env, 'LOG_LEVEL', LOG_LEVELS, 'info'),
    secretsFile,
    storageAdapter,
    storageEndpoint,
    storageLocalDir: raw(env, 'STORAGE_LOCAL_DIR') ?? join(tmpdir(), 'tahub-storage'),
    backupBucket: bucket(env, 'BACKUP_BUCKET'),
    opsBucket: bucket(env, 'OPS_BUCKET'),
    emailAdapter,
    emailFrom,
    emailCaptureDir: raw(env, 'EMAIL_CAPTURE_DIR'),
    resendBaseUrl: raw(env, 'RESEND_BASE_URL') ?? 'https://api.resend.com',
    neonEgressLimitBytes: Number(limit),
    dateOverride,
    testNow,
    pgDumpBin: raw(env, 'PG_DUMP_BIN'),
    uploadFault: fault,
    restoreScratchAdminUrl: raw(env, 'RESTORE_SCRATCH_ADMIN_URL'),
  };
}

/** The jobs' secret file (infra/gcp/50-secrets.sh): a missing key fails before any work. */
export function checkJobSecrets(config: JobConfig, secrets: AppSecrets): void {
  const need: (keyof AppSecrets)[] = ['databaseUrl'];
  if (config.emailAdapter === 'resend') need.push('resendApiKey');
  if (config.storageAdapter === 'r2')
    need.push('r2AccessKeyId', 'r2SecretAccessKey', 'opsR2AccessKeyId', 'opsR2SecretAccessKey');
  for (const key of need) {
    if (secrets[key] === undefined)
      throw new ConfigError(`secret ${key}`, 'is required by this job');
  }
}
