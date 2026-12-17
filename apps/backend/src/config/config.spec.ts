import { ConfigError, loadConfig } from './config.js';
import { TEST_CLOUD_TASKS_ENV } from '../testing/gcp.js';

const base = { APP_ENV: 'local' };
const CLOUD_TASKS = {
  ...TEST_CLOUD_TASKS_ENV,
};

describe('loadConfig', () => {
  it('requires APP_ENV and names it in the error', () => {
    expect(() => loadConfig({})).toThrow(ConfigError);
    expect(() => loadConfig({})).toThrow(/APP_ENV/);
    expect(() => loadConfig({ APP_ENV: 'prod' })).toThrow(/APP_ENV/);
  });

  it('applies the documented defaults', () => {
    const c = loadConfig(base);
    expect(c).toMatchObject({
      appEnv: 'local',
      port: 8080,
      enableTestHooks: false,
      resendBaseUrl: 'https://api.resend.com',
      neonApiBaseUrl: 'https://console.neon.tech/api/v2',
      queueAdapter: 'memory', // T-035: local/ci run parse jobs in process by default
      rateLimitEmailPerHour: 5,
      rateLimitIpPerHour: 20,
      parseStuckTimeoutMs: 5 * 60_000,
      parseBudgetBaseMs: 30_000,
      parseBudgetPerPageMs: 6_000,
      parseBudgetMaxMs: 110_000,
      signedPutTtlS: 600,
      signedGetTtlS: 300,
      uploadExpiryH: 24,
      freeDbLimitBytes: 1024 ** 3,
      freeStorageLimitBytes: 10 * 1024 ** 3,
      neonEgressLimitBytes: 5 * 1024 ** 3,
      neonCuHoursLimit: 100,
      alertLevels: [70, 90],
      maintenanceDbHour: 2,
      photoMaxMegapixels: 40,
      pageMaxMegapixels: 40,
      pdfMaxPages: 20,
      parserImpl: 'rules',
    });
    expect(c.storageEndpoint).toBeUndefined();
  });

  it('reads overrides from the environment', () => {
    const c = loadConfig({
      ...base,
      PORT: '3000',
      RESEND_BASE_URL: 'http://localhost:8025',
      STORAGE_ENDPOINT: 'http://localhost:9000',
      RATE_LIMIT_EMAIL_PER_HOUR: '2',
      PARSE_BUDGET_BASE_MS: '1000',
      PARSE_BUDGET_MAX_MS: '5000',
      ALERT_LEVELS: '50, 80,95',
      MAINTENANCE_DB_HOUR: '0',
    });
    expect(c.port).toBe(3000);
    expect(c.resendBaseUrl).toBe('http://localhost:8025');
    expect(c.storageEndpoint).toBe('http://localhost:9000');
    expect(c.rateLimitEmailPerHour).toBe(2);
    expect(c.parseBudgetMaxMs).toBe(5000);
    expect(c.alertLevels).toEqual([50, 80, 95]);
    expect(c.maintenanceDbHour).toBe(0);
  });

  it.each([
    ['RATE_LIMIT_EMAIL_PER_HOUR', 'abc'],
    ['RATE_LIMIT_IP_PER_HOUR', '-1'],
    ['PARSE_STUCK_TIMEOUT_MS', '1.5'],
    ['SIGNED_PUT_TTL_S', '0'],
    ['MAINTENANCE_DB_HOUR', '24'],
    ['ALERT_LEVELS', '70,150'],
    ['ALERT_LEVELS', ''],
    ['QUEUE_ADAPTER', 'rabbit'],
    ['RESEND_BASE_URL', 'not a url'],
    ['STORAGE_ENDPOINT', 'ftp://x'],
    ['PHOTO_MAX_MEGAPIXELS', '0'],
    ['PARSER_IMPL', 'magic'],
    ['ENABLE_TEST_HOOKS', 'yes'],
  ])('rejects %s=%j and names the setting', (key, value) => {
    expect(() => loadConfig({ ...base, [key]: value })).toThrow(new RegExp(key));
  });

  it('rejects an inconsistent parse budget', () => {
    expect(() => loadConfig({ ...base, PARSE_BUDGET_BASE_MS: '200000' })).toThrow(
      /PARSE_BUDGET_MAX_MS/,
    );
  });

  it('never echoes a value in the error message', () => {
    try {
      loadConfig({ ...base, RESEND_BASE_URL: 'https://user:s3cret-token@example.test ?bad' });
      throw new Error('should have thrown');
    } catch (e) {
      expect((e as Error).message).not.toContain('s3cret-token');
    }
  });

  describe('T-005 settings', () => {
    it('defaults: ROLE api, local frontend origin, version dev, no secret file, info logs', () => {
      expect(loadConfig(base)).toMatchObject({
        role: 'api',
        frontendOrigin: 'http://localhost:8787',
        gitSha: 'dev',
        secretsFile: undefined,
        logLevel: 'info',
      });
    });

    it('reads ROLE, FRONTEND_ORIGIN, GIT_SHA, SECRETS_FILE and LOG_LEVEL', () => {
      expect(
        loadConfig({
          ...base,
          ROLE: 'worker',
          FRONTEND_ORIGIN: 'https://tahub-stg.example.workers.dev',
          GIT_SHA: '0123abc',
          SECRETS_FILE: '/secrets/api.json',
          LOG_LEVEL: 'debug',
        }),
      ).toMatchObject({
        role: 'worker',
        frontendOrigin: 'https://tahub-stg.example.workers.dev',
        gitSha: '0123abc',
        secretsFile: '/secrets/api.json',
        logLevel: 'debug',
      });
    });

    it.each([
      ['ROLE', 'jobs'],
      ['FRONTEND_ORIGIN', 'not a url'],
      ['FRONTEND_ORIGIN', 'https://tahub.example.dev/app'],
      ['GIT_SHA', 'has spaces'],
      ['LOG_LEVEL', 'trace'],
    ])('refuses a bad %s', (key, value) => {
      expect(() => loadConfig({ ...base, [key]: value })).toThrow(new RegExp(key));
    });

    it.each(['staging', 'production'])('%s requires FRONTEND_ORIGIN and SECRETS_FILE', (env) => {
      expect(() => loadConfig({ APP_ENV: env, SECRETS_FILE: '/s' })).toThrow(/FRONTEND_ORIGIN/);
      expect(() =>
        loadConfig({ APP_ENV: env, FRONTEND_ORIGIN: 'https://tahub.example.dev' }),
      ).toThrow(/SECRETS_FILE/);
      expect(
        loadConfig({
          APP_ENV: env,
          FRONTEND_ORIGIN: 'https://tahub.example.dev',
          SECRETS_FILE: '/s',
          EMAIL_FROM: 'no-reply@example.test', // T-016: the api's sender is required there too
          R2_ACCOUNT_ID: '0123456789abcdef0123456789abcdef', // T-033: R2 is the storage there
          STORAGE_BUCKET: `tahub-${env}-cv`,
          ...CLOUD_TASKS, // T-035
        }).appEnv,
      ).toBe(env);
    });
  });
});

describe('T-033 storage settings', () => {
  const prot = {
    FRONTEND_ORIGIN: 'https://tahub.example.dev',
    SECRETS_FILE: '/s',
    EMAIL_FROM: 'no-reply@example.test',
    ...CLOUD_TASKS,
  };

  it('local/ci default to the local stand-in on the backend origin', () => {
    const c = loadConfig({ APP_ENV: 'ci', PORT: '18480' });
    expect(c).toMatchObject({
      storageAdapter: 'local',
      storageBucket: 'tahub-local-cv',
      storagePublicOrigin: 'http://127.0.0.1:18480',
    });
    expect(c.storageLocalDir).toMatch(/tahub-storage$/);
  });

  it.each(['staging', 'production'])(
    '%s defaults to r2, refuses local and needs the account and the bucket',
    (env) => {
      expect(() => loadConfig({ APP_ENV: env, ...prot, STORAGE_BUCKET: 'tahub-x-cv' })).toThrow(
        /R2_ACCOUNT_ID/,
      );
      expect(() => loadConfig({ APP_ENV: env, ...prot, R2_ACCOUNT_ID: 'a'.repeat(32) })).toThrow(
        /STORAGE_BUCKET/,
      );
      expect(() =>
        loadConfig({
          APP_ENV: env,
          ...prot,
          STORAGE_ADAPTER: 'local',
          STORAGE_BUCKET: 'tahub-x-cv',
        }),
      ).toThrow(/STORAGE_ADAPTER/);
      const c = loadConfig({
        APP_ENV: env,
        ...prot,
        R2_ACCOUNT_ID: 'a'.repeat(32),
        STORAGE_BUCKET: 'tahub-x-cv',
      });
      expect(c).toMatchObject({ storageAdapter: 'r2', storageBucket: 'tahub-x-cv' });
    },
  );

  it.each([
    ['R2_ACCOUNT_ID', 'ABC'],
    ['STORAGE_BUCKET', 'Bad_Bucket'],
    ['STORAGE_PUBLIC_ORIGIN', 'http://127.0.0.1:1/path'],
    ['STORAGE_ADAPTER', 's3'],
  ])('rejects %s=%j', (key, value) => {
    expect(() => loadConfig({ APP_ENV: 'local', [key]: value })).toThrow(new RegExp(key));
  });
});

describe('T-035 queue settings', () => {
  const prot = {
    FRONTEND_ORIGIN: 'https://tahub.example.dev',
    SECRETS_FILE: '/s',
    EMAIL_FROM: 'no-reply@example.test',
    R2_ACCOUNT_ID: 'a'.repeat(32),
    STORAGE_BUCKET: 'tahub-x-cv',
  };

  it('staging/production use Cloud Tasks; the api needs queue, worker URL and invoker account', () => {
    for (const k of Object.keys(CLOUD_TASKS)) {
      const env: Record<string, string> = { APP_ENV: 'staging', ...prot, ...CLOUD_TASKS };
      delete env[k];
      expect(() => loadConfig(env)).toThrow(new RegExp(k));
    }
    const c = loadConfig({ APP_ENV: 'production', ...prot, ...CLOUD_TASKS });
    expect(c).toMatchObject({
      queueAdapter: 'cloud-tasks',
      cloudTasksQueue: CLOUD_TASKS.CLOUD_TASKS_QUEUE,
      parseJobUrl: CLOUD_TASKS.PARSE_JOB_URL,
      cloudTasksBaseUrl: 'https://cloudtasks.googleapis.com',
      metadataBaseUrl: 'http://metadata.google.internal',
      queueMinBackoffMs: 5_000,
      queueMaxBackoffMs: 30_000,
    });
    // The worker only serves tasks.
    expect(loadConfig({ APP_ENV: 'staging', ...prot, ROLE: 'worker' }).queueAdapter).toBe(
      'cloud-tasks',
    );
  });

  it.each(['memory', 'http'])('%s is refused in staging and production', (q) => {
    for (const env of ['staging', 'production'])
      expect(() => loadConfig({ APP_ENV: env, ...prot, ...CLOUD_TASKS, QUEUE_ADAPTER: q })).toThrow(
        /QUEUE_ADAPTER/,
      );
  });

  it('http needs PARSE_JOB_URL; bad values name the setting', () => {
    expect(() => loadConfig({ APP_ENV: 'ci', QUEUE_ADAPTER: 'http' })).toThrow(/PARSE_JOB_URL/);
    expect(
      loadConfig({
        APP_ENV: 'ci',
        QUEUE_ADAPTER: 'http',
        PARSE_JOB_URL: 'http://127.0.0.1:8081/internal/parse-jobs',
      }).parseJobUrl,
    ).toBe('http://127.0.0.1:8081/internal/parse-jobs');
    expect(() => loadConfig({ APP_ENV: 'ci', CLOUD_TASKS_QUEUE: 'parse-cv' })).toThrow(
      /CLOUD_TASKS_QUEUE/,
    );
    expect(() => loadConfig({ APP_ENV: 'ci', CLOUD_TASKS_SERVICE_ACCOUNT: 'x@y' })).toThrow(
      /CLOUD_TASKS_SERVICE_ACCOUNT/,
    );
    expect(() =>
      loadConfig({ APP_ENV: 'ci', QUEUE_MIN_BACKOFF_MS: '10', QUEUE_MAX_BACKOFF_MS: '5' }),
    ).toThrow(/QUEUE_MAX_BACKOFF_MS/);
  });
});

describe('T-069 photo combine settings', () => {
  it('local/ci default to the ImageMagick stand-in; staging/production to vips and refuse the stand-in', () => {
    expect(loadConfig({ APP_ENV: 'ci' })).toMatchObject({
      photoTools: 'imagemagick',
      combineSlotWaitMs: 20_000,
    });
    const prot = {
      FRONTEND_ORIGIN: 'https://tahub.example.dev',
      SECRETS_FILE: '/s',
      EMAIL_FROM: 'no-reply@example.test',
      R2_ACCOUNT_ID: 'a'.repeat(32),
      STORAGE_BUCKET: 'tahub-x-cv',
      ...CLOUD_TASKS,
    };
    expect(loadConfig({ APP_ENV: 'staging', ...prot }).photoTools).toBe('vips');
    expect(() =>
      loadConfig({ APP_ENV: 'production', ...prot, PHOTO_TOOLS: 'imagemagick' }),
    ).toThrow(/PHOTO_TOOLS/);
  });
});

describe('T-014 settings', () => {
  it('reads and normalises ADMIN_BOOTSTRAP_EMAIL, OPS_REFRESH_JOB and RUN_API_BASE_URL', () => {
    const c = loadConfig({
      APP_ENV: 'local',
      ADMIN_BOOTSTRAP_EMAIL: 'First.Admin@Example.TEST',
      OPS_REFRESH_JOB: 'projects/tahub-stg-000/locations/asia-southeast1/jobs/tahub-ops-refresh',
      RUN_API_BASE_URL: 'http://127.0.0.1:9999/',
    });
    expect(c).toMatchObject({
      adminBootstrapEmail: 'first.admin@example.test',
      adminBootstrapName: 'Admin',
      runApiBaseUrl: 'http://127.0.0.1:9999',
    });
    expect(loadConfig({ APP_ENV: 'local' })).toMatchObject({
      adminBootstrapEmail: undefined,
      opsRefreshJob: undefined,
      runApiBaseUrl: 'https://run.googleapis.com',
    });
  });

  it.each([
    ['ADMIN_BOOTSTRAP_EMAIL', 'not-an-email'],
    ['ADMIN_BOOTSTRAP_NAME', 'x'.repeat(121)],
    ['OPS_REFRESH_JOB', 'tahub-ops-refresh'],
    ['RUN_API_BASE_URL', 'ftp://x'],
  ])('rejects %s=%j', (key, value) => {
    expect(() => loadConfig({ APP_ENV: 'local', [key]: value })).toThrow(new RegExp(key));
  });
});
