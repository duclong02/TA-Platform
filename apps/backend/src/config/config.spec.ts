import { ConfigError, loadConfig } from './config.js';

const base = { APP_ENV: 'local' };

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
      queueAdapter: 'cloud-tasks',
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
});
