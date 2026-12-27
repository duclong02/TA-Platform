// T-053: configuration of the backup and restore-test jobs. TC-143: the test hooks of
// TEST_PLAN §11.3 item 12 are refused in staging and production.
import { ConfigError } from '../config/config.js';
import { checkJobSecrets, checkOpsSecrets, loadJobConfig, loadOpsConfig } from './job-config.js';

const ACCOUNT = '0'.repeat(32);
const staging = {
  APP_ENV: 'staging',
  SECRETS_FILE: '/secrets/backup.json',
  R2_ACCOUNT_ID: ACCOUNT,
  BACKUP_BUCKET: 'tahub-stg-backups',
  OPS_BUCKET: 'tahub-stg-ops',
  EMAIL_FROM: 'TA Talent Hub <no-reply@example.test>',
};
const HOOKS = {
  TEST_NOW: '2026-12-01T19:05:00Z',
  PG_DUMP_BIN: '/tmp/pg_dump',
  BACKUP_TEST_UPLOAD_FAULT: 'truncate',
  RESTORE_SCRATCH_ADMIN_URL: 'postgresql://u@127.0.0.1:5432/postgres',
};

describe('job configuration', () => {
  it('reads a staging environment: R2, Resend, 5 GiB egress limit', () => {
    expect(loadJobConfig(staging)).toMatchObject({
      storageAdapter: 'r2',
      storageEndpoint: `https://${ACCOUNT}.r2.cloudflarestorage.com`,
      backupBucket: 'tahub-stg-backups',
      opsBucket: 'tahub-stg-ops',
      emailAdapter: 'resend',
      neonEgressLimitBytes: 5 * 1024 ** 3,
      enableTestHooks: false,
    });
  });

  it.each(Object.entries(HOOKS))('TC-143 refuses %s in staging and production', (key, value) => {
    for (const APP_ENV of ['staging', 'production'])
      expect(() => loadJobConfig({ ...staging, APP_ENV, [key]: value })).toThrow(ConfigError);
  });

  it('TC-143 refuses a test hook without ENABLE_TEST_HOOKS, and the hooks switch itself in staging', () => {
    const ci = { ...staging, APP_ENV: 'ci' };
    for (const [key, value] of Object.entries(HOOKS))
      expect(() => loadJobConfig({ ...ci, [key]: value })).toThrow(/ENABLE_TEST_HOOKS/);
    expect(() => loadJobConfig({ ...staging, ENABLE_TEST_HOOKS: 'true' })).toThrow(ConfigError);
  });

  it('allows BACKUP_DATE_OVERRIDE in staging (TC-151 smoke run) but never in production', () => {
    const env = { ...staging, BACKUP_DATE_OVERRIDE: '2026-12-20' };
    expect(loadJobConfig(env).dateOverride).toBe('2026-12-20');
    expect(() => loadJobConfig({ ...env, APP_ENV: 'production' })).toThrow(ConfigError);
    for (const bad of ['2026-13-01', '2026-02-30', 'tomorrow', '2026-1-1'])
      expect(() => loadJobConfig({ ...staging, BACKUP_DATE_OVERRIDE: bad })).toThrow(ConfigError);
  });

  it('requires the buckets and, in staging/production, the secret file, sender and account', () => {
    for (const key of Object.keys(staging).filter((k) => k !== 'APP_ENV'))
      expect(() => loadJobConfig({ ...staging, [key]: '' })).toThrow(ConfigError);
  });

  it('refuses the local stand-ins in staging and production', () => {
    for (const [key, value] of [
      ['STORAGE_ADAPTER', 'local'],
      ['EMAIL_ADAPTER', 'capture'],
    ] as const)
      expect(() => loadJobConfig({ ...staging, [key]: value })).toThrow(ConfigError);
  });

  it('names every secret a staging run needs', () => {
    const config = loadJobConfig(staging);
    const all = {
      proxyAuthKeys: [],
      databaseUrl: 'postgresql://x/y',
      resendApiKey: 'r'.repeat(20),
      r2AccessKeyId: 'a'.repeat(20),
      r2SecretAccessKey: 'b'.repeat(20),
      opsR2AccessKeyId: 'c'.repeat(20),
      opsR2SecretAccessKey: 'd'.repeat(20),
    };
    expect(() => checkJobSecrets(config, all)).not.toThrow();
    for (const key of Object.keys(all).filter((k) => k !== 'proxyAuthKeys'))
      expect(() => checkJobSecrets(config, { ...all, [key]: undefined })).toThrow(key);
  });
});

describe('ops job configuration', () => {
  const ops = {
    APP_ENV: 'staging',
    SECRETS_FILE: '/secrets/ops.json',
    R2_ACCOUNT_ID: ACCOUNT,
    OPS_BUCKET: 'tahub-stg-ops',
    EMAIL_FROM: 'TA Talent Hub <no-reply@example.test>',
    NEON_PROJECT_ID: 'still-sun-123456',
    GCP_PROJECT_ID: 'tahub-stg',
  };

  it('needs no backups bucket and has the ADR-0012 defaults', () => {
    expect(loadOpsConfig(ops)).toMatchObject({
      storageAdapter: 'r2',
      opsBucket: 'tahub-stg-ops',
      opsDbHour: 2,
      neonApiBaseUrl: 'https://console.neon.tech/api/v2',
      monitoringApiBaseUrl: 'https://monitoring.googleapis.com',
      metadataBaseUrl: 'http://metadata.google.internal',
      cloudflareApiBaseUrl: 'https://api.cloudflare.com/client/v4',
      cloudflareAccountId: ACCOUNT,
      neonEgressLimitBytes: 5 * 1024 ** 3,
      neonCuHoursLimit: 100,
      freeDbLimitBytes: 1024 ** 3,
      freeStorageLimitBytes: 10 * 1024 ** 3,
      alertLevels: [70, 90],
    });
  });

  it('takes CLOUDFLARE_ACCOUNT_ID, else the R2 account', () => {
    const other = 'a'.repeat(32);
    expect(loadOpsConfig({ ...ops, CLOUDFLARE_ACCOUNT_ID: other }).cloudflareAccountId).toBe(other);
  });

  it.each(['OPS_BUCKET', 'EMAIL_FROM', 'NEON_PROJECT_ID', 'GCP_PROJECT_ID', 'SECRETS_FILE'])(
    'requires %s in staging',
    (key) => {
      expect(() => loadOpsConfig({ ...ops, [key]: '' })).toThrow(ConfigError);
    },
  );

  it.each([
    ['NEON_PROJECT_ID', '../projects'],
    ['GCP_PROJECT_ID', 'a/b'],
    ['OPS_DB_HOUR', '24'],
    ['NEON_CU_HOURS_LIMIT', '0'],
    ['FREE_DB_LIMIT_BYTES', '1.5'],
    ['ALERT_LEVELS', '70,101'],
    ['TEST_NOW', '2026-12-01T00:00:00Z'],
  ])('refuses %s=%s in staging', (key, value) => {
    expect(() => loadOpsConfig({ ...ops, [key]: value })).toThrow(ConfigError);
  });

  // R1-02: the base URLs receive bearer tokens and keys, so they are hooks, https or not.
  it.each([
    'NEON_API_BASE_URL',
    'MONITORING_API_BASE_URL',
    'CLOUDFLARE_API_BASE_URL',
    'METADATA_BASE_URL',
    'RESEND_BASE_URL',
    'STORAGE_ENDPOINT',
  ])('TC-143 refuses %s in staging and production, in both kinds of job', (key) => {
    const value = 'https://stub.example.test';
    for (const APP_ENV of ['staging', 'production']) {
      expect(() => loadOpsConfig({ ...ops, APP_ENV, [key]: value })).toThrow(key);
      expect(() => loadJobConfig({ ...staging, APP_ENV, [key]: value })).toThrow(key);
    }
    expect(() => loadOpsConfig({ ...ops, APP_ENV: 'ci', [key]: value })).not.toThrow();
  });

  it('needs the database, mail and ops-bucket secrets; the Neon key may be absent', () => {
    const config = loadOpsConfig(ops);
    const secrets = {
      proxyAuthKeys: [],
      databaseUrl: 'postgresql://u@db.example.test/x',
      resendApiKey: 'r'.repeat(32),
      r2AccessKeyId: 'a'.repeat(32),
      r2SecretAccessKey: 's'.repeat(32),
    };
    expect(() => checkOpsSecrets(config, secrets, 'refresh')).not.toThrow();
    for (const key of ['databaseUrl', 'resendApiKey', 'r2AccessKeyId', 'r2SecretAccessKey'])
      expect(() => checkOpsSecrets(config, { ...secrets, [key]: undefined }, 'refresh')).toThrow(
        key,
      );
  });

  // R1-06: a check that is silently off is worse than a job that fails (the failure is mailed).
  it('the hourly run of staging and production needs the Cloudflare token and account', () => {
    const secrets = {
      proxyAuthKeys: [],
      databaseUrl: 'postgresql://u@db.example.test/x',
      resendApiKey: 'r'.repeat(32),
      r2AccessKeyId: 'a'.repeat(32),
      r2SecretAccessKey: 's'.repeat(32),
    };
    const withToken = { ...secrets, cloudflareApiToken: 't'.repeat(32) };
    for (const APP_ENV of ['staging', 'production']) {
      const config = loadOpsConfig({ ...ops, APP_ENV });
      expect(() => checkOpsSecrets(config, secrets, 'hourly')).toThrow('cloudflareApiToken');
      expect(() => checkOpsSecrets(config, withToken, 'hourly')).not.toThrow();
      expect(() =>
        checkOpsSecrets({ ...config, cloudflareAccountId: undefined }, withToken, 'hourly'),
      ).toThrow('CLOUDFLARE_ACCOUNT_ID');
      // The refresh after a user change does not count Workers requests.
      expect(() => checkOpsSecrets(config, secrets, 'refresh')).not.toThrow();
    }
    expect(() =>
      checkOpsSecrets(loadOpsConfig({ ...ops, APP_ENV: 'ci' }), secrets, 'hourly'),
    ).not.toThrow();
  });
});
