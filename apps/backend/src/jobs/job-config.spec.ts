// T-053: configuration of the backup and restore-test jobs. TC-143: the test hooks of
// TEST_PLAN §11.3 item 12 are refused in staging and production.
import { ConfigError } from '../config/config.js';
import { checkJobSecrets, loadJobConfig } from './job-config.js';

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
