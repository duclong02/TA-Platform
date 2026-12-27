// Runtime secrets (T-005, ADR-0011, ADR-0012 round 3). They come from ONE mounted secret file per
// runtime and are read once at start-up. They are never read from environment variables, so no
// child process can find them in its own or its parent's environment block.
//
// File format (default chosen in T-005; no ADR fixes it): one JSON object.
//   { "proxyAuthKeys": ["<current>", "<next>"], "databaseUrl": "postgresql://..." }
// Unknown keys are ignored so later tasks can add their own (R2 token, Resend key, ...).
import { readFileSync } from 'node:fs';
import { ConfigError, type AppConfig } from './config.js';

export interface AppSecrets {
  /** X-Proxy-Auth values accepted from the edge Worker: current, plus the next one during a rotation (ADR-0008). */
  proxyAuthKeys: readonly string[];
  /** Runtime database URL (Neon pooled, app role `tahub_app`, ADR-0013). Unset = no database configured. */
  databaseUrl: string | undefined;
  /** Resend API key (T-016, ADR-0006). Required when EMAIL_ADAPTER is resend; sending access only. */
  resendApiKey?: string | undefined;
  /** R2 API token as S3 credentials (T-033, ADR-0005): CV bucket only. Required when STORAGE_ADAPTER is r2. */
  r2AccessKeyId?: string | undefined;
  r2SecretAccessKey?: string | undefined;
  /** T-053: read-only R2 token of the ops bucket, in the backup jobs' secret only (ADR-0012). */
  opsR2AccessKeyId?: string | undefined;
  opsR2SecretAccessKey?: string | undefined;
  /** T-070: Neon project-scoped API key and Cloudflare analytics token, in the ops secret only. */
  neonApiKey?: string | undefined;
  cloudflareApiToken?: string | undefined;
}

export const NO_SECRETS: AppSecrets = Object.freeze({ proxyAuthKeys: [], databaseUrl: undefined });

/** Below this length a proxy key is too easy to guess. */
export const MIN_PROXY_KEY_LENGTH = 32;

function fail(key: string, problem: string): never {
  // Names the key, never the value.
  throw new ConfigError(`secret ${key}`, problem);
}

export function parseSecrets(json: string): AppSecrets {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    fail('file', 'must be a JSON object');
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    fail('file', 'must be a JSON object');
  }
  const obj = data as Record<string, unknown>;

  const keys = obj.proxyAuthKeys ?? [];
  if (!Array.isArray(keys) || keys.length > 2) {
    fail('proxyAuthKeys', 'must be a list of at most 2 strings (current and next)');
  }
  for (const k of keys) {
    if (typeof k !== 'string' || k.length < MIN_PROXY_KEY_LENGTH) {
      fail(
        'proxyAuthKeys',
        `entries must be strings of at least ${MIN_PROXY_KEY_LENGTH} characters`,
      );
    }
  }

  const db = obj.databaseUrl;
  if (db !== undefined && (typeof db !== 'string' || !/^postgres(ql)?:\/\//.test(db))) {
    fail('databaseUrl', 'must be a postgresql:// URL');
  }

  const resend = obj.resendApiKey;
  if (
    resend !== undefined &&
    (typeof resend !== 'string' || !/^[\x21-\x7e]{16,256}$/.test(resend))
  ) {
    fail('resendApiKey', 'must be a string of 16-256 printable characters');
  }

  for (const [id, secret] of [
    ['r2AccessKeyId', 'r2SecretAccessKey'],
    ['opsR2AccessKeyId', 'opsR2SecretAccessKey'],
  ] as const) {
    for (const k of [id, secret]) {
      const v = obj[k];
      if (v !== undefined && (typeof v !== 'string' || !/^[\x21-\x7e]{16,128}$/.test(v))) {
        fail(k, 'must be a string of 16-128 printable characters');
      }
    }
    if ((obj[id] === undefined) !== (obj[secret] === undefined)) {
      fail(id, `and ${secret} must be given together`);
    }
  }

  for (const k of ['neonApiKey', 'cloudflareApiToken']) {
    const v = obj[k];
    if (v !== undefined && (typeof v !== 'string' || !/^[\x21-\x7e]{8,256}$/.test(v))) {
      fail(k, 'must be a string of 8-256 printable characters');
    }
  }

  return Object.freeze({
    proxyAuthKeys: Object.freeze([...(keys as string[])]),
    databaseUrl: db as string | undefined,
    resendApiKey: resend as string | undefined,
    r2AccessKeyId: obj.r2AccessKeyId as string | undefined,
    r2SecretAccessKey: obj.r2SecretAccessKey as string | undefined,
    opsR2AccessKeyId: obj.opsR2AccessKeyId as string | undefined,
    opsR2SecretAccessKey: obj.opsR2SecretAccessKey as string | undefined,
    neonApiKey: obj.neonApiKey as string | undefined,
    cloudflareApiToken: obj.cloudflareApiToken as string | undefined,
  });
}

/** Secrets the configuration needs (checked at start-up, so a missing key fails before serving). */
export function checkSecretsFor(
  config: Pick<AppConfig, 'emailAdapter' | 'role'>,
  secrets: AppSecrets,
): void {
  // Only the api sends mail (EmailModule is api-only); the worker secret holds no Resend key.
  if (
    config.role === 'api' &&
    config.emailAdapter === 'resend' &&
    secrets.resendApiKey === undefined
  ) {
    fail('resendApiKey', 'is required when EMAIL_ADAPTER is resend');
  }
}

/** T-033: both roles read and write the CV bucket, so r2 storage needs the R2 key pair. */
export function checkStorageSecrets(
  config: Pick<AppConfig, 'storageAdapter'>,
  secrets: AppSecrets,
): void {
  if (config.storageAdapter === 'r2' && secrets.r2AccessKeyId === undefined) {
    fail('r2AccessKeyId', 'is required when STORAGE_ADAPTER is r2');
  }
}

/** Read the mounted secret file once. No file configured = no secrets (every /api call is then refused). */
export function loadSecrets(path: string | undefined): AppSecrets {
  if (path === undefined) return NO_SECRETS;
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    fail('file', 'cannot be read (SECRETS_FILE)');
  }
  return parseSecrets(text);
}
