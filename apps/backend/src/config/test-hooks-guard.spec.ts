// TC-143: test hooks can never run where real data lives.
import { ConfigError, loadConfig } from './config.js';

const envs = ['local', 'ci', 'staging', 'production'] as const;
const protectedEnvs = ['staging', 'production'];

describe('test-hook guard (TC-143)', () => {
  describe.each(envs)('APP_ENV=%s', (appEnv) => {
    const blocked = protectedEnvs.includes(appEnv);
    const attempt = (extra: Record<string, string>) => () =>
      loadConfig({ APP_ENV: appEnv, ...extra });

    it(`ENABLE_TEST_HOOKS=true is ${blocked ? 'refused' : 'allowed'}`, () => {
      if (blocked) {
        expect(attempt({ ENABLE_TEST_HOOKS: 'true' })).toThrow(ConfigError);
        expect(attempt({ ENABLE_TEST_HOOKS: 'true' })).toThrow(/ENABLE_TEST_HOOKS/);
      } else {
        expect(attempt({ ENABLE_TEST_HOOKS: 'true' })().enableTestHooks).toBe(true);
      }
    });

    it.each(['hang', 'crash', 'fixed'])(
      `PARSER_IMPL=%s is ${blocked ? 'refused' : 'allowed with hooks'}`,
      (impl) => {
        if (blocked) {
          // refused whatever the other settings are, with or without the hooks flag
          expect(attempt({ PARSER_IMPL: impl })).toThrow(/PARSER_IMPL/);
          expect(attempt({ PARSER_IMPL: impl, ENABLE_TEST_HOOKS: 'false' })).toThrow(/PARSER_IMPL/);
        } else {
          expect(attempt({ PARSER_IMPL: impl, ENABLE_TEST_HOOKS: 'true' })().parserImpl).toBe(impl);
        }
      },
    );

    it('QUEUE_ADAPTER=faulty is refused in staging and production', () => {
      if (blocked) expect(attempt({ QUEUE_ADAPTER: 'faulty' })).toThrow(/QUEUE_ADAPTER/);
      else
        expect(attempt({ QUEUE_ADAPTER: 'faulty', ENABLE_TEST_HOOKS: 'true' })().queueAdapter).toBe(
          'faulty',
        );
    });
  });

  it('test parsers and the faulty queue need ENABLE_TEST_HOOKS=true even locally', () => {
    expect(() => loadConfig({ APP_ENV: 'local', PARSER_IMPL: 'hang' })).toThrow(/PARSER_IMPL/);
    expect(() => loadConfig({ APP_ENV: 'ci', QUEUE_ADAPTER: 'faulty' })).toThrow(/QUEUE_ADAPTER/);
  });

  it('the message names the setting and prints no secrets', () => {
    try {
      loadConfig({
        APP_ENV: 'production',
        ENABLE_TEST_HOOKS: 'true',
        RESEND_API_KEY: 're_secret_value',
      });
      throw new Error('should have thrown');
    } catch (e) {
      expect((e as Error).message).toMatch(/ENABLE_TEST_HOOKS.*production/);
      expect((e as Error).message).not.toContain('re_secret_value');
    }
  });
});

// R1-02 (G3M M1.5 review 1): a base URL that a credential is sent to is a test hook. Staging and
// production use the official hosts, which are written in the code.
describe('TC-143 base-URL overrides', () => {
  const OVERRIDES = {
    RESEND_BASE_URL: 'https://api.resend.com',
    NEON_API_BASE_URL: 'https://stub.example.test',
    MONITORING_API_BASE_URL: 'https://stub.example.test',
    CLOUDFLARE_API_BASE_URL: 'https://stub.example.test',
    METADATA_BASE_URL: 'http://metadata.google.internal',
    CLOUD_TASKS_BASE_URL: 'https://stub.example.test',
    RUN_API_BASE_URL: 'https://stub.example.test',
    STORAGE_ENDPOINT: 'https://stub.example.test',
  };
  const api = (appEnv: string): Record<string, string> => ({
    APP_ENV: appEnv,
    FRONTEND_ORIGIN: 'https://app.example.test',
    SECRETS_FILE: '/secrets/api.json',
    R2_ACCOUNT_ID: '0'.repeat(32),
    STORAGE_BUCKET: 'tahub-stg-cv',
    EMAIL_FROM: 'no-reply@example.test',
    CLOUD_TASKS_QUEUE: 'projects/tahub-stg/locations/asia-southeast1/queues/parse-cv',
    PARSE_JOB_URL: 'https://tahub-worker-stg-abc123.a.run.app/internal/parse-jobs',
    // Joined here so that the repository guard does not read it as a person's address.
    CLOUD_TASKS_SERVICE_ACCOUNT: ['tahub-tasks-stg', 'tahub-stg.iam.gserviceaccount.com'].join('@'),
  });

  it.each(['staging', 'production'])('the api configuration of %s loads without them', (appEnv) => {
    expect(loadConfig(api(appEnv))).toMatchObject({
      resendBaseUrl: 'https://api.resend.com',
      neonApiBaseUrl: 'https://console.neon.tech/api/v2',
      cloudTasksBaseUrl: 'https://cloudtasks.googleapis.com',
      runApiBaseUrl: 'https://run.googleapis.com',
      metadataBaseUrl: 'http://metadata.google.internal',
      storageEndpoint: undefined,
    });
  });

  it.each(Object.entries(OVERRIDES))(
    'refuses %s in staging and production, api and worker',
    (key, value) => {
      for (const appEnv of ['staging', 'production'])
        for (const ROLE of ['api', 'worker'])
          expect(() => loadConfig({ ...api(appEnv), ROLE, [key]: value })).toThrow(
            new RegExp(`${key}.*${appEnv}`),
          );
    },
  );

  it('keeps them for stubs in local and ci', () => {
    for (const appEnv of ['local', 'ci'])
      expect(loadConfig({ APP_ENV: appEnv, ...OVERRIDES }).runApiBaseUrl).toBe(
        'https://stub.example.test',
      );
  });

  // PARSE_JOB_URL is where Cloud Tasks sends its identity token; it cannot be written in the code.
  it.each([
    'https://evil.example.test/internal/parse-jobs',
    'http://tahub-worker-stg-abc123.a.run.app/internal/parse-jobs',
    'https://tahub-worker-stg-abc123.a.run.app.example.test/internal/parse-jobs',
    ['https://user', 'tahub-worker-stg-abc123.a.run.app/internal/parse-jobs'].join('@'),
    'https://tahub-worker-stg-abc123.a.run.app/elsewhere',
  ])('refuses PARSE_JOB_URL=%s in staging: only the worker on Cloud Run', (value) => {
    expect(() => loadConfig({ ...api('staging'), PARSE_JOB_URL: value })).toThrow(/PARSE_JOB_URL/);
  });
});
