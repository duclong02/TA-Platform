import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Typed, validated configuration (T-061). One place reads process.env; everything else gets AppConfig.
// Errors name the setting and never print its value, so a mistyped secret-like value is not leaked.

export const APP_ENVS = ['local', 'ci', 'staging', 'production'] as const;
export type AppEnv = (typeof APP_ENVS)[number];

/**
 * T-035 (ADR-0009): `cloud-tasks` in staging/production; `memory` runs the parse job in this
 * process and `http` posts it to a local worker process (PARSE_JOB_URL), both with Cloud Tasks'
 * retry rules and both local/ci only; `faulty` is the T-062 test adapter.
 */
export const QUEUE_ADAPTERS = ['cloud-tasks', 'memory', 'http', 'faulty'] as const;
export type QueueAdapter = (typeof QUEUE_ADAPTERS)[number];

/** Which half of the backend this process is (ADR-0002): `api` behind the Worker, `worker` IAM-only. */
export const ROLES = ['api', 'worker'] as const;
export type Role = (typeof ROLES)[number];

/** T-016: `resend` sends for real (ADR-0006); `capture` keeps mail for tests (local/CI only). */
export const EMAIL_ADAPTERS = ['resend', 'capture'] as const;
export type EmailAdapter = (typeof EMAIL_ADAPTERS)[number];

/** T-033: `r2` in staging/production (ADR-0005); `local` = the on-disk stand-in (local/ci only). */
export const STORAGE_ADAPTERS = ['r2', 'local'] as const;
export type StorageAdapter = (typeof STORAGE_ADAPTERS)[number];

/** T-069: `vips` in the image (ADR-0011); `imagemagick` is a local/CI stand-in, refused in staging/production. */
export const PHOTO_TOOLS = ['vips', 'imagemagick'] as const;
export type PhotoToolsName = (typeof PHOTO_TOOLS)[number];

export const LOG_LEVELS = ['debug', 'info', 'warn', 'error'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export const PARSER_IMPLS = ['rules', 'hang', 'crash', 'fixed'] as const;
export type ParserImpl = (typeof PARSER_IMPLS)[number];

/** Settings that only make sense in tests (TC-143). */
const TEST_PARSER_IMPLS: readonly ParserImpl[] = ['hang', 'crash', 'fixed'];
const PROTECTED_ENVS: readonly AppEnv[] = ['staging', 'production'];

/**
 * Base URLs that a token, key or signed request is sent to. They exist to point local and CI runs
 * at stubs; in staging and production they are refused like any test hook (TC-143), so the official
 * hosts written in the code are the only ones a credential can reach.
 */
const ENDPOINT_OVERRIDES = [
  'RESEND_BASE_URL',
  'NEON_API_BASE_URL',
  'MONITORING_API_BASE_URL',
  'CLOUDFLARE_API_BASE_URL',
  'METADATA_BASE_URL',
  'CLOUD_TASKS_BASE_URL',
  'RUN_API_BASE_URL',
  'STORAGE_ENDPOINT',
] as const;

export interface AppConfig {
  appEnv: AppEnv;
  /** ROLE (T-005). Default api. */
  role: Role;
  port: number;
  /** The frontend origin that state-changing requests must send as `Origin` (CSRF, ADR-0015). */
  frontendOrigin: string;
  /** Git SHA of the image, returned by getHealth (INT-013.1). */
  gitSha: string;
  /** Path of the mounted secret file (ADR-0012 round 3). Secrets are never read from the environment. */
  secretsFile: string | undefined;
  logLevel: LogLevel;
  /** Mounts /__test/* routes and swaps in the TestClock. Refused in staging and production. */
  enableTestHooks: boolean;
  parserImpl: ParserImpl;
  /** T-062: PARSER_IMPL=crash crashes the first N parses of each file, then succeeds (0 = always). */
  parserCrashTimes: number;
  /** T-062: QUEUE_ADAPTER=faulty only: injected faults (redeliver=N,delay=MS,crash=0+1). */
  queueFaults: string;
  queueAdapter: QueueAdapter;
  resendBaseUrl: string;
  /** T-016. Default capture in local/ci, resend in staging/production; capture is refused there. */
  emailAdapter: EmailAdapter;
  /** Sender, `Name <address>` or `address` (ADR-0006: the company domain). Required in staging/production. */
  emailFrom: string;
  /** Capture only: also relay each message to this SMTP server (Mailpit, `smtp://host:port`). */
  captureSmtpUrl: string | undefined;
  /** Capture only: also write each message as JSON into this directory. */
  emailCaptureDir: string | undefined;
  /** T-014 (ADR-0015): first Admin, created at start when no Admin exists. Lower-cased. */
  adminBootstrapEmail: string | undefined;
  /** Display name of that Admin (default "Admin"). */
  adminBootstrapName: string;
  /** T-014: Cloud Run job started after every user change (`projects/P/locations/L/jobs/tahub-ops-refresh`). Unset = none. */
  opsRefreshJob: string | undefined;
  /** Cloud Run Admin API base (a stub in tests). */
  runApiBaseUrl: string;
  /** Unset = the real R2 endpoint derived from the account (set by the storage task). */
  storageEndpoint: string | undefined;
  /** T-033. Default local in local/ci, r2 in staging/production; local is refused there. */
  storageAdapter: StorageAdapter;
  /** The environment's private CV bucket (ADR-0005 `tahub-<env>-cv`). Required for r2 in staging/production. */
  storageBucket: string;
  /** R2 account id (32 hex); the S3 endpoint is https://<id>.r2.cloudflarestorage.com unless STORAGE_ENDPOINT is set. */
  r2AccountId: string | undefined;
  /** local adapter: directory holding the bucket (shared by an api and a worker process). */
  storageLocalDir: string;
  /** local adapter: origin written into presigned URLs (the backend's own origin by default). */
  storagePublicOrigin: string;
  neonApiBaseUrl: string;
  /**
   * Decision #24: database pool settings for PrismaPg. min 0 and a short idle timeout let idle
   * connections close, so Neon can suspend (scale to zero) between bursts of traffic.
   */
  dbPoolMin: number;
  dbPoolIdleTimeoutMs: number;
  rateLimitEmailPerHour: number;
  rateLimitIpPerHour: number;
  /** cloud-tasks: `projects/<p>/locations/<l>/queues/<q>` (ADR-0009 queue `parse-cv`). */
  cloudTasksQueue: string | undefined;
  /** cloud-tasks and http: the worker's runParseJob URL (`https://tahub-worker-…/internal/parse-jobs`). */
  parseJobUrl: string | undefined;
  /** cloud-tasks: service account whose OIDC token Cloud Tasks sends to the worker (`tahub-tasks-<env>`). */
  cloudTasksServiceAccount: string | undefined;
  /** Cloud Tasks API base (a stub in tests). */
  cloudTasksBaseUrl: string;
  /** Metadata server base for the access token (a stub in tests). */
  metadataBaseUrl: string;
  /** memory/http: retry backoff, ADR-0009 minBackoff 5 s, maxBackoff 30 s. */
  queueMinBackoffMs: number;
  queueMaxBackoffMs: number;
  parseStuckTimeoutMs: number;
  parseBudgetBaseMs: number;
  parseBudgetPerPageMs: number;
  parseBudgetMaxMs: number;
  signedPutTtlS: number;
  signedGetTtlS: number;
  uploadExpiryH: number;
  freeDbLimitBytes: number;
  freeStorageLimitBytes: number;
  neonEgressLimitBytes: number;
  neonCuHoursLimit: number;
  /** Percent of a free limit at which Admins are alerted (Q-047: 70; 90 again, TC-124). */
  alertLevels: number[];
  /** Hour of day (Asia/Ho_Chi_Minh) of the daily database maintenance window (ADR-0009). */
  maintenanceDbHour: number;
  photoMaxMegapixels: number;
  /** T-069: image tools of the photo combine. Default vips in staging/production, imagemagick in local/ci. */
  photoTools: PhotoToolsName;
  /** T-069: how long a capture waits for the instance's combine slot before 503 BUSY (ADR-0011: 20 s). */
  combineSlotWaitMs: number;
  pageMaxMegapixels: number;
  pdfMaxPages: number;
}

export type Env = Record<string, string | undefined>;

export class ConfigError extends Error {
  constructor(
    readonly setting: string,
    problem: string,
  ) {
    super(`Invalid configuration: ${setting} ${problem}`);
    this.name = 'ConfigError';
  }
}

function raw(env: Env, key: string): string | undefined {
  const v = env[key];
  return v === undefined || v.trim() === '' ? undefined : v.trim();
}

function int(
  env: Env,
  key: string,
  fallback: number,
  min: number,
  max = Number.MAX_SAFE_INTEGER,
): number {
  const v = env[key];
  if (v === undefined) return fallback;
  if (!/^\d+$/.test(v.trim())) throw new ConfigError(key, 'must be a whole number');
  const n = Number(v.trim());
  if (!Number.isSafeInteger(n) || n < min || n > max) {
    throw new ConfigError(key, `must be between ${min} and ${max}`);
  }
  return n;
}

function url(env: Env, key: string, fallback: string | undefined): string | undefined {
  const v = raw(env, key);
  if (v === undefined) return fallback;
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    throw new ConfigError(key, 'must be an http(s) URL');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:')
    throw new ConfigError(key, 'must be an http(s) URL');
  return v.replace(/\/+$/, '');
}

export function refuseEndpointOverrides(env: Env, appEnv: AppEnv): void {
  if (!PROTECTED_ENVS.includes(appEnv)) return;
  for (const key of ENDPOINT_OVERRIDES) {
    if (raw(env, key) !== undefined)
      throw new ConfigError(key, `must not be set when APP_ENV is ${appEnv}`);
  }
}

/** Cloud Tasks sends its OIDC token here, so outside local/CI only the worker on Cloud Run. */
const CLOUD_RUN_PARSE_JOB_URL =
  /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*\.run\.app\/internal\/parse-jobs$/;

function oneOf<T extends string>(env: Env, key: string, allowed: readonly T[], fallback: T): T {
  const v = raw(env, key);
  if (v === undefined) return fallback;
  if (!(allowed as readonly string[]).includes(v))
    throw new ConfigError(key, `must be one of ${allowed.join(', ')}`);
  return v as T;
}

function bool(env: Env, key: string): boolean {
  const v = raw(env, key);
  if (v === undefined || v === 'false') return false;
  if (v === 'true') return true;
  throw new ConfigError(key, 'must be true or false');
}

function levels(env: Env, key: string, fallback: number[]): number[] {
  const v = env[key];
  if (v === undefined) return fallback;
  const parts = v.split(',').map((p) => p.trim());
  if (parts.some((p) => !/^\d+$/.test(p)))
    throw new ConfigError(key, 'must be a comma-separated list of percentages');
  const out = parts.map(Number);
  if (out.some((n) => n < 1 || n > 100))
    throw new ConfigError(key, 'percentages must be between 1 and 100');
  return [...new Set(out)].sort((a, b) => a - b);
}

const GIB = 1024 ** 3;

function storageSettings(
  env: Env,
  isProtected: boolean,
  appEnv: AppEnv,
  port: number,
): Pick<
  AppConfig,
  | 'storageEndpoint'
  | 'storageAdapter'
  | 'storageBucket'
  | 'r2AccountId'
  | 'storageLocalDir'
  | 'storagePublicOrigin'
> {
  const storageAdapter = oneOf(
    env,
    'STORAGE_ADAPTER',
    STORAGE_ADAPTERS,
    isProtected ? 'r2' : 'local',
  );
  if (isProtected && storageAdapter === 'local') {
    throw new ConfigError('STORAGE_ADAPTER', `local must not be used when APP_ENV is ${appEnv}`);
  }
  const storageEndpoint = url(env, 'STORAGE_ENDPOINT', undefined);
  const r2AccountId = raw(env, 'R2_ACCOUNT_ID');
  if (r2AccountId !== undefined && !/^[0-9a-f]{32}$/.test(r2AccountId)) {
    throw new ConfigError('R2_ACCOUNT_ID', 'must be 32 lower-case hex characters');
  }
  if (storageAdapter === 'r2' && r2AccountId === undefined && storageEndpoint === undefined) {
    throw new ConfigError(
      'R2_ACCOUNT_ID',
      'is required when STORAGE_ADAPTER is r2 (or set STORAGE_ENDPOINT)',
    );
  }
  const bucket = raw(env, 'STORAGE_BUCKET');
  if (bucket === undefined && isProtected) {
    throw new ConfigError('STORAGE_BUCKET', `is required when APP_ENV is ${appEnv}`);
  }
  const storageBucket = bucket ?? 'tahub-local-cv';
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(storageBucket)) {
    throw new ConfigError('STORAGE_BUCKET', 'must be a bucket name (3-63 of a-z, 0-9, -)');
  }
  const storagePublicOrigin = url(
    env,
    'STORAGE_PUBLIC_ORIGIN',
    `http://127.0.0.1:${port}`,
  ) as string;
  if (new URL(storagePublicOrigin).origin !== storagePublicOrigin) {
    throw new ConfigError(
      'STORAGE_PUBLIC_ORIGIN',
      'must be an origin (scheme://host[:port], no path)',
    );
  }
  return {
    storageEndpoint,
    storageAdapter,
    storageBucket,
    r2AccountId,
    storageLocalDir: raw(env, 'STORAGE_LOCAL_DIR') ?? join(tmpdir(), 'tahub-storage'),
    storagePublicOrigin,
  };
}

/** `Name <local@domain>` or `local@domain`; no CR/LF, quotes or angle brackets in the name (header injection). */
const EMAIL_FROM = /^(?:[^\r\n<>"]{1,100} )?<?[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}>?$/;
const LOCAL_EMAIL_FROM = 'TA Talent Hub <no-reply@example.test>';

function emailSettings(
  env: Env,
  isProtected: boolean,
  appEnv: AppEnv,
  role: Role,
): Pick<AppConfig, 'emailAdapter' | 'emailFrom' | 'captureSmtpUrl' | 'emailCaptureDir'> {
  const emailAdapter = oneOf(
    env,
    'EMAIL_ADAPTER',
    EMAIL_ADAPTERS,
    isProtected ? 'resend' : 'capture',
  );
  if (isProtected && emailAdapter === 'capture') {
    throw new ConfigError('EMAIL_ADAPTER', `capture must not be used when APP_ENV is ${appEnv}`);
  }
  const from = raw(env, 'EMAIL_FROM');
  // Only the api sends mail; the worker has no mail credentials at all (TC-149).
  if (from === undefined && isProtected && role === 'api') {
    throw new ConfigError('EMAIL_FROM', `is required when APP_ENV is ${appEnv}`);
  }
  const emailFrom = from ?? LOCAL_EMAIL_FROM;
  const bracketed = emailFrom.includes('<');
  if (!EMAIL_FROM.test(emailFrom) || bracketed !== emailFrom.endsWith('>')) {
    throw new ConfigError('EMAIL_FROM', 'must be "Name <address>" or "address"');
  }
  const smtp = raw(env, 'CAPTURE_SMTP_URL');
  let captureSmtpUrl: string | undefined;
  if (smtp !== undefined) {
    let u: URL | undefined;
    try {
      u = new URL(smtp);
    } catch {
      u = undefined;
    }
    if (u?.protocol !== 'smtp:' || u.hostname === '' || u.port === '') {
      throw new ConfigError('CAPTURE_SMTP_URL', 'must be smtp://host:port');
    }
    captureSmtpUrl = `smtp://${u.host}`;
  }
  const emailCaptureDir = raw(env, 'EMAIL_CAPTURE_DIR');
  if (emailAdapter !== 'capture') {
    for (const [k, v] of [
      ['CAPTURE_SMTP_URL', captureSmtpUrl],
      ['EMAIL_CAPTURE_DIR', emailCaptureDir],
    ] as const) {
      if (v !== undefined) throw new ConfigError(k, 'needs EMAIL_ADAPTER=capture');
    }
  }
  return { emailAdapter, emailFrom, captureSmtpUrl, emailCaptureDir };
}

const QUEUE_PATH =
  /^projects\/[a-z][a-z0-9-]{4,28}[a-z0-9]\/locations\/[a-z0-9-]+\/queues\/[A-Za-z0-9-]{1,100}$/;
const SERVICE_ACCOUNT =
  /^[a-z][a-z0-9-]{4,28}[a-z0-9]@[a-z][a-z0-9-]{4,28}[a-z0-9]\.iam\.gserviceaccount\.com$/;

/** The adapter, with the TC-143 guard (checked first, before any other setting). */
function queueAdapterOf(
  env: Env,
  isProtected: boolean,
  appEnv: AppEnv,
  enableTestHooks: boolean,
): QueueAdapter {
  const queueAdapter = oneOf(
    env,
    'QUEUE_ADAPTER',
    QUEUE_ADAPTERS,
    isProtected ? 'cloud-tasks' : 'memory',
  );
  if (queueAdapter === 'faulty' && (isProtected || !enableTestHooks)) {
    throw new ConfigError(
      'QUEUE_ADAPTER',
      isProtected
        ? `faulty queue must not be used when APP_ENV is ${appEnv}`
        : 'faulty needs ENABLE_TEST_HOOKS=true',
    );
  }
  if (isProtected && (queueAdapter === 'memory' || queueAdapter === 'http')) {
    throw new ConfigError(
      'QUEUE_ADAPTER',
      `${queueAdapter} must not be used when APP_ENV is ${appEnv}`,
    );
  }
  return queueAdapter;
}

function queueSettings(
  env: Env,
  queueAdapter: QueueAdapter,
  role: Role,
): Pick<
  AppConfig,
  | 'queueAdapter'
  | 'cloudTasksQueue'
  | 'parseJobUrl'
  | 'cloudTasksServiceAccount'
  | 'cloudTasksBaseUrl'
  | 'metadataBaseUrl'
  | 'queueMinBackoffMs'
  | 'queueMaxBackoffMs'
> {
  const cloudTasksQueue = raw(env, 'CLOUD_TASKS_QUEUE');
  if (cloudTasksQueue !== undefined && !QUEUE_PATH.test(cloudTasksQueue)) {
    throw new ConfigError(
      'CLOUD_TASKS_QUEUE',
      'must be projects/<project>/locations/<region>/queues/<queue>',
    );
  }
  const parseJobUrl = url(env, 'PARSE_JOB_URL', undefined);
  const sa = raw(env, 'CLOUD_TASKS_SERVICE_ACCOUNT');
  if (sa !== undefined && !SERVICE_ACCOUNT.test(sa)) {
    throw new ConfigError('CLOUD_TASKS_SERVICE_ACCOUNT', 'must be a service account email');
  }
  // Only the api enqueues; the worker serves the tasks.
  if (role === 'api' && queueAdapter === 'cloud-tasks') {
    for (const [k, v] of [
      ['CLOUD_TASKS_QUEUE', cloudTasksQueue],
      ['PARSE_JOB_URL', parseJobUrl],
      ['CLOUD_TASKS_SERVICE_ACCOUNT', sa],
    ] as const)
      if (v === undefined)
        throw new ConfigError(k, 'is required when QUEUE_ADAPTER is cloud-tasks');
  }
  if (role === 'api' && queueAdapter === 'http' && parseJobUrl === undefined) {
    throw new ConfigError('PARSE_JOB_URL', 'is required when QUEUE_ADAPTER is http');
  }
  const queueMinBackoffMs = int(env, 'QUEUE_MIN_BACKOFF_MS', 5_000, 0, 600_000);
  const queueMaxBackoffMs = int(env, 'QUEUE_MAX_BACKOFF_MS', 30_000, 0, 3_600_000);
  if (queueMaxBackoffMs < queueMinBackoffMs) {
    throw new ConfigError('QUEUE_MAX_BACKOFF_MS', 'must be at least QUEUE_MIN_BACKOFF_MS');
  }
  return {
    queueAdapter,
    cloudTasksQueue,
    parseJobUrl,
    cloudTasksServiceAccount: sa,
    cloudTasksBaseUrl: url(
      env,
      'CLOUD_TASKS_BASE_URL',
      'https://cloudtasks.googleapis.com',
    ) as string,
    metadataBaseUrl: url(env, 'METADATA_BASE_URL', 'http://metadata.google.internal') as string,
    queueMinBackoffMs,
    queueMaxBackoffMs,
  };
}

const PLAIN_EMAIL = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const JOB_NAME =
  /^projects\/[a-z][a-z0-9-]{4,28}[a-z0-9]\/locations\/[a-z0-9-]+\/jobs\/[a-z][a-z0-9-]{0,62}$/;

function userSettings(
  env: Env,
): Pick<
  AppConfig,
  'adminBootstrapEmail' | 'adminBootstrapName' | 'opsRefreshJob' | 'runApiBaseUrl'
> {
  const email = raw(env, 'ADMIN_BOOTSTRAP_EMAIL');
  if (email !== undefined && (email.length > 254 || !PLAIN_EMAIL.test(email))) {
    throw new ConfigError('ADMIN_BOOTSTRAP_EMAIL', 'must be an email address');
  }
  const name = (raw(env, 'ADMIN_BOOTSTRAP_NAME') ?? 'Admin').normalize('NFC');
  // eslint-disable-next-line no-control-regex
  if (name.length > 120 || /[\u0000-\u001f\u007f]/.test(name)) {
    throw new ConfigError(
      'ADMIN_BOOTSTRAP_NAME',
      'must be 1-120 characters without control characters',
    );
  }
  const job = raw(env, 'OPS_REFRESH_JOB');
  if (job !== undefined && !JOB_NAME.test(job)) {
    throw new ConfigError(
      'OPS_REFRESH_JOB',
      'must be projects/<project>/locations/<region>/jobs/<job>',
    );
  }
  return {
    adminBootstrapEmail: email?.toLowerCase(),
    adminBootstrapName: name,
    opsRefreshJob: job,
    runApiBaseUrl: url(env, 'RUN_API_BASE_URL', 'https://run.googleapis.com') as string,
  };
}

/**
 * Read and validate the process environment. Throws ConfigError (naming the setting) on the first problem.
 * The test-hook guard (TC-143) is part of loading, so no process can start with it violated.
 */
export function loadConfig(env: Env = process.env): AppConfig {
  const appEnv = ((): AppEnv => {
    const v = raw(env, 'APP_ENV');
    if (v === undefined)
      throw new ConfigError('APP_ENV', `is required (one of ${APP_ENVS.join(', ')})`);
    if (!(APP_ENVS as readonly string[]).includes(v))
      throw new ConfigError('APP_ENV', `must be one of ${APP_ENVS.join(', ')}`);
    return v as AppEnv;
  })();

  const enableTestHooks = bool(env, 'ENABLE_TEST_HOOKS');
  const parserImpl = oneOf(env, 'PARSER_IMPL', PARSER_IMPLS, 'rules');

  // TC-143: nothing that fakes behaviour may run where real data lives, whatever else is set.
  const isProtected = PROTECTED_ENVS.includes(appEnv);
  if (isProtected && enableTestHooks) {
    throw new ConfigError('ENABLE_TEST_HOOKS', `must not be true when APP_ENV is ${appEnv}`);
  }
  if (TEST_PARSER_IMPLS.includes(parserImpl) && (isProtected || !enableTestHooks)) {
    throw new ConfigError(
      'PARSER_IMPL',
      isProtected
        ? `must not be a test parser when APP_ENV is ${appEnv}`
        : 'is a test parser and needs ENABLE_TEST_HOOKS=true',
    );
  }
  const queueAdapter = queueAdapterOf(env, isProtected, appEnv, enableTestHooks);
  refuseEndpointOverrides(env, appEnv);
  const parseJobUrlSetting = raw(env, 'PARSE_JOB_URL');
  if (
    isProtected &&
    parseJobUrlSetting !== undefined &&
    !CLOUD_RUN_PARSE_JOB_URL.test(parseJobUrlSetting)
  ) {
    throw new ConfigError(
      'PARSE_JOB_URL',
      `must be https://<worker>.run.app/internal/parse-jobs when APP_ENV is ${appEnv}`,
    );
  }

  const frontendOrigin = url(
    env,
    'FRONTEND_ORIGIN',
    isProtected ? undefined : 'http://localhost:8787',
  );
  if (frontendOrigin === undefined) {
    throw new ConfigError('FRONTEND_ORIGIN', `is required when APP_ENV is ${appEnv}`);
  }
  if (new URL(frontendOrigin).origin !== frontendOrigin) {
    throw new ConfigError('FRONTEND_ORIGIN', 'must be an origin (scheme://host[:port], no path)');
  }
  const secretsFile = raw(env, 'SECRETS_FILE');
  if (isProtected && secretsFile === undefined) {
    throw new ConfigError('SECRETS_FILE', `is required when APP_ENV is ${appEnv}`);
  }
  const gitSha = raw(env, 'GIT_SHA') ?? 'dev';
  if (!/^[0-9A-Za-z._-]{1,64}$/.test(gitSha)) {
    throw new ConfigError('GIT_SHA', 'must be 1-64 characters of [0-9A-Za-z._-]');
  }

  const role = oneOf(env, 'ROLE', ROLES, 'api');
  const port = int(env, 'PORT', 8080, 1, 65535);
  const config: AppConfig = {
    appEnv,
    role,
    port,
    frontendOrigin,
    gitSha,
    secretsFile,
    logLevel: oneOf(env, 'LOG_LEVEL', LOG_LEVELS, 'info'),
    enableTestHooks,
    parserImpl,
    parserCrashTimes: int(env, 'PARSER_CRASH_TIMES', 0, 0, 10),
    queueFaults: ((): string => {
      const v = raw(env, 'QUEUE_FAULTS') ?? '';
      if (v !== '' && queueAdapter !== 'faulty')
        throw new ConfigError('QUEUE_FAULTS', 'needs QUEUE_ADAPTER=faulty');
      if (
        v !== '' &&
        !/^(?:(?:redeliver|delay)=\d+|crash=\d+(?:\+\d+)*)(?:,(?:(?:redeliver|delay)=\d+|crash=\d+(?:\+\d+)*))*$/.test(
          v,
        )
      )
        throw new ConfigError(
          'QUEUE_FAULTS',
          'must be a comma list of redeliver=N, delay=MS, crash=0+1',
        );
      return v;
    })(),
    ...queueSettings(env, queueAdapter, role),
    resendBaseUrl: url(env, 'RESEND_BASE_URL', 'https://api.resend.com') as string,
    ...emailSettings(env, isProtected, appEnv, role),
    ...userSettings(env),
    ...storageSettings(env, isProtected, appEnv, port),
    neonApiBaseUrl: url(env, 'NEON_API_BASE_URL', 'https://console.neon.tech/api/v2') as string,
    dbPoolMin: int(env, 'DB_POOL_MIN', 0, 0, 10),
    dbPoolIdleTimeoutMs: int(env, 'DB_POOL_IDLE_TIMEOUT_MS', 10_000, 1_000, 10_000),
    rateLimitEmailPerHour: int(env, 'RATE_LIMIT_EMAIL_PER_HOUR', 5, 0),
    rateLimitIpPerHour: int(env, 'RATE_LIMIT_IP_PER_HOUR', 20, 0),
    parseStuckTimeoutMs: int(env, 'PARSE_STUCK_TIMEOUT_MS', 5 * 60_000, 1),
    parseBudgetBaseMs: int(env, 'PARSE_BUDGET_BASE_MS', 30_000, 0),
    parseBudgetPerPageMs: int(env, 'PARSE_BUDGET_PER_PAGE_MS', 6_000, 0),
    parseBudgetMaxMs: int(env, 'PARSE_BUDGET_MAX_MS', 110_000, 1),
    signedPutTtlS: int(env, 'SIGNED_PUT_TTL_S', 600, 1),
    signedGetTtlS: int(env, 'SIGNED_GET_TTL_S', 300, 1),
    uploadExpiryH: int(env, 'UPLOAD_EXPIRY_H', 24, 1),
    freeDbLimitBytes: int(env, 'FREE_DB_LIMIT_BYTES', GIB, 1),
    freeStorageLimitBytes: int(env, 'FREE_STORAGE_LIMIT_BYTES', 10 * GIB, 1),
    neonEgressLimitBytes: int(env, 'NEON_EGRESS_LIMIT_BYTES', 5 * GIB, 1),
    neonCuHoursLimit: int(env, 'NEON_CU_HOURS_LIMIT', 100, 1),
    alertLevels: levels(env, 'ALERT_LEVELS', [70, 90]),
    maintenanceDbHour: int(env, 'MAINTENANCE_DB_HOUR', 2, 0, 23),
    photoMaxMegapixels: int(env, 'PHOTO_MAX_MEGAPIXELS', 40, 1),
    photoTools: ((): PhotoToolsName => {
      const t = oneOf(env, 'PHOTO_TOOLS', PHOTO_TOOLS, isProtected ? 'vips' : 'imagemagick');
      if (isProtected && t === 'imagemagick')
        throw new ConfigError(
          'PHOTO_TOOLS',
          `imagemagick must not be used when APP_ENV is ${appEnv}`,
        );
      return t;
    })(),
    combineSlotWaitMs: int(env, 'COMBINE_SLOT_WAIT_MS', 20_000, 0, 120_000),
    pageMaxMegapixels: int(env, 'PAGE_MAX_MEGAPIXELS', 40, 1),
    pdfMaxPages: int(env, 'PDF_MAX_PAGES', 20, 1),
  };

  if (config.parseBudgetBaseMs > config.parseBudgetMaxMs) {
    throw new ConfigError('PARSE_BUDGET_MAX_MS', 'must be at least PARSE_BUDGET_BASE_MS');
  }
  return config;
}
