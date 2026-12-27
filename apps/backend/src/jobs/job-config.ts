// Configuration of the Cloud Run jobs `tahub-backup`, `tahub-restore-test` (T-053) and `tahub-ops`,
// `tahub-ops-refresh` (T-070), ADR-0012 round 3. The jobs serve no requests, so they read their own
// few settings and not the services' AppConfig. Errors name the setting and never print its value.
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  APP_ENVS,
  ConfigError,
  EMAIL_ADAPTERS,
  LOG_LEVELS,
  refuseEndpointOverrides,
  STORAGE_ADAPTERS,
  type AppEnv,
  type EmailAdapter,
  type Env,
  type LogLevel,
  type StorageAdapter,
} from '../config/config.js';
import type { AppSecrets } from '../config/secrets.js';
import type { OpsMode } from './ops/mode.js';

/** What every job reads. */
export interface BaseJobConfig {
  appEnv: AppEnv;
  enableTestHooks: boolean;
  logLevel: LogLevel;
  secretsFile: string | undefined;
  storageAdapter: StorageAdapter;
  /** r2 only: `https://<account>.r2.cloudflarestorage.com` unless STORAGE_ENDPOINT is set. */
  storageEndpoint: string;
  storageLocalDir: string;
  opsBucket: string;
  emailAdapter: EmailAdapter;
  emailFrom: string;
  emailCaptureDir: string | undefined;
  resendBaseUrl: string;
  /** Test hook (TEST_PLAN §11.3 item 12), only with ENABLE_TEST_HOOKS. */
  testNow: Date | undefined;
}

/** `tahub-backup` and `tahub-restore-test`. */
export interface JobConfig extends BaseJobConfig {
  backupBucket: string;
  neonEgressLimitBytes: number;
  /** ICT date the backup run acts as (staging retention check). */
  dateOverride: string | undefined;
  /** Test hooks (TEST_PLAN §11.3 item 12), only with ENABLE_TEST_HOOKS. */
  pgDumpBin: string | undefined;
  uploadFault: 'truncate' | undefined;
  restoreScratchAdminUrl: string | undefined;
}

/** `tahub-ops` and `tahub-ops-refresh` (T-070). They hold no token of the backups bucket. */
export interface OpsConfig extends BaseJobConfig {
  /** ICT hour from which the hourly run may open the database once a day. */
  opsDbHour: number;
  neonApiBaseUrl: string;
  neonProjectId: string;
  neonEgressLimitBytes: number;
  neonCuHoursLimit: number;
  freeDbLimitBytes: number;
  freeStorageLimitBytes: number;
  /** Levels in percent for Neon egress and CU-hours (100 is always added). */
  alertLevels: number[];
  gcpProjectId: string;
  monitoringApiBaseUrl: string;
  metadataBaseUrl: string;
  cloudflareApiBaseUrl: string;
  /** The Cloudflare account of the Worker; the R2 account unless set. */
  cloudflareAccountId: string | undefined;
}

const GIB = 1024 ** 3;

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

function number(env: Env, key: string, fallback: number, min: number, max: number): number {
  const v = raw(env, key) ?? String(fallback);
  const n = Number(v);
  if (!/^\d+$/.test(v) || !Number.isSafeInteger(n) || n < min || n > max)
    throw new ConfigError(key, `must be a whole number from ${min} to ${max}`);
  return n;
}

const bytes = (env: Env, key: string, fallback: number): number =>
  number(env, key, fallback, 1, Number.MAX_SAFE_INTEGER);

function loadBaseConfig(env: Env): BaseJobConfig {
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
  refuseEndpointOverrides(env, appEnv);

  const testNowText = raw(env, 'TEST_NOW');
  const testNow = testNowText === undefined ? undefined : new Date(testNowText);
  if (testNow !== undefined && Number.isNaN(testNow.getTime()))
    throw new ConfigError('TEST_NOW', 'must be an ISO date and time');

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

  return {
    appEnv,
    enableTestHooks,
    logLevel: oneOf(env, 'LOG_LEVEL', LOG_LEVELS, 'info'),
    secretsFile,
    storageAdapter,
    storageEndpoint,
    storageLocalDir: raw(env, 'STORAGE_LOCAL_DIR') ?? join(tmpdir(), 'tahub-storage'),
    opsBucket: bucket(env, 'OPS_BUCKET'),
    emailAdapter,
    emailFrom,
    emailCaptureDir: raw(env, 'EMAIL_CAPTURE_DIR'),
    resendBaseUrl: raw(env, 'RESEND_BASE_URL') ?? 'https://api.resend.com',
    testNow,
  };
}

export function loadJobConfig(env: Env = process.env): JobConfig {
  const base = loadBaseConfig(env);
  const fault = raw(env, 'BACKUP_TEST_UPLOAD_FAULT');
  if (fault !== undefined && fault !== 'truncate')
    throw new ConfigError('BACKUP_TEST_UPLOAD_FAULT', 'must be truncate');

  // Only an execution with overrides can set it (roles/run.jobsExecutorWithOverrides, which only
  // the CTO's staging identity holds). A wrong date could delete dumps, so production refuses it.
  const dateOverride = raw(env, 'BACKUP_DATE_OVERRIDE');
  if (dateOverride !== undefined && base.appEnv === 'production')
    throw new ConfigError('BACKUP_DATE_OVERRIDE', 'must not be set when APP_ENV is production');
  if (dateOverride !== undefined && !isoDate(dateOverride))
    throw new ConfigError('BACKUP_DATE_OVERRIDE', 'must be a date, YYYY-MM-DD');

  return {
    ...base,
    backupBucket: bucket(env, 'BACKUP_BUCKET'),
    neonEgressLimitBytes: bytes(env, 'NEON_EGRESS_LIMIT_BYTES', 5 * GIB),
    dateOverride,
    pgDumpBin: raw(env, 'PG_DUMP_BIN'),
    uploadFault: fault,
    restoreScratchAdminUrl: raw(env, 'RESTORE_SCRATCH_ADMIN_URL'),
  };
}

/** A base URL that bearer tokens are sent to. Only local/CI may override it (TC-143). */
function apiBase(env: Env, key: string, official: string): string {
  const v = raw(env, key) ?? official;
  if (!/^https?:\/\/[^\s?#]+$/.test(v)) throw new ConfigError(key, 'must be an http(s) URL');
  return v.replace(/\/+$/, '');
}

/** An id that goes into a URL path. */
function identifier(env: Env, key: string): string {
  const v = required(env, key);
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(v))
    throw new ConfigError(key, 'must be an id (a-z, 0-9, -)');
  return v;
}

export function loadOpsConfig(env: Env = process.env): OpsConfig {
  const base = loadBaseConfig(env);
  const levels = (raw(env, 'ALERT_LEVELS') ?? '70,90').split(',').map((p) => p.trim());
  if (levels.some((p) => !/^\d+$/.test(p) || Number(p) < 1 || Number(p) > 100))
    throw new ConfigError('ALERT_LEVELS', 'must be a comma-separated list of percentages');
  return {
    ...base,
    opsDbHour: number(env, 'OPS_DB_HOUR', 2, 0, 23),
    neonApiBaseUrl: apiBase(env, 'NEON_API_BASE_URL', 'https://console.neon.tech/api/v2'),
    neonProjectId: identifier(env, 'NEON_PROJECT_ID'),
    neonEgressLimitBytes: bytes(env, 'NEON_EGRESS_LIMIT_BYTES', 5 * GIB),
    neonCuHoursLimit: number(env, 'NEON_CU_HOURS_LIMIT', 100, 1, 1_000_000),
    freeDbLimitBytes: bytes(env, 'FREE_DB_LIMIT_BYTES', GIB),
    freeStorageLimitBytes: bytes(env, 'FREE_STORAGE_LIMIT_BYTES', 10 * GIB),
    alertLevels: [...new Set(levels.map(Number))].sort((a, b) => a - b),
    gcpProjectId: identifier(env, 'GCP_PROJECT_ID'),
    monitoringApiBaseUrl: apiBase(
      env,
      'MONITORING_API_BASE_URL',
      'https://monitoring.googleapis.com',
    ),
    // The metadata server has no https; it is reachable only from the instance itself.
    metadataBaseUrl: apiBase(env, 'METADATA_BASE_URL', 'http://metadata.google.internal'),
    cloudflareApiBaseUrl: apiBase(
      env,
      'CLOUDFLARE_API_BASE_URL',
      'https://api.cloudflare.com/client/v4',
    ),
    cloudflareAccountId: raw(env, 'CLOUDFLARE_ACCOUNT_ID') ?? raw(env, 'R2_ACCOUNT_ID'),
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

/**
 * The ops secret: the R2 pair is that of the ops bucket. The Neon key is not required here: without
 * it the hourly run mails that the source cannot be read. The hourly run of staging and production
 * needs the Cloudflare token and account, or the Workers check would be off without a word (R1-06);
 * the failed execution is mailed by the alert policy tahub-<env>-ops-failed.
 */
export function checkOpsSecrets(config: OpsConfig, secrets: AppSecrets, mode: OpsMode): void {
  const need: (keyof AppSecrets)[] = ['databaseUrl'];
  if (mode === 'hourly' && (config.appEnv === 'staging' || config.appEnv === 'production')) {
    need.push('cloudflareApiToken');
    if (config.cloudflareAccountId === undefined)
      throw new ConfigError(
        'CLOUDFLARE_ACCOUNT_ID',
        `is required when APP_ENV is ${config.appEnv}`,
      );
  }
  if (config.emailAdapter === 'resend') need.push('resendApiKey');
  if (config.storageAdapter === 'r2') need.push('r2AccessKeyId', 'r2SecretAccessKey');
  for (const key of need) {
    if (secrets[key] === undefined)
      throw new ConfigError(`secret ${key}`, 'is required by this job');
  }
}
