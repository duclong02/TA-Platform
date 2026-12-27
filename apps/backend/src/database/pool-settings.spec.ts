// Decision #24 (CTO): the runtime pool keeps no idle connection and closes idle ones within 10 s,
// so Neon can suspend between bursts. Settings come from config (DB_POOL_MIN,
// DB_POOL_IDLE_TIMEOUT_MS) with those defaults.
import { ConfigError, loadConfig } from '../config/config.js';
import { createDatabase, DEFAULT_POOL, poolConfig } from './database.module.js';

const URL = 'postgresql://tahub:tahub@127.0.0.1:1/none';

describe('database pool settings (decision #24)', () => {
  it('defaults to min 0 and a 10 s idle timeout', () => {
    const c = loadConfig({ APP_ENV: 'local' });
    expect({ min: c.dbPoolMin, idle: c.dbPoolIdleTimeoutMs }).toEqual({ min: 0, idle: 10_000 });
    expect(DEFAULT_POOL).toEqual({ min: 0, idleTimeoutMillis: 10_000 });
  });

  it('reads DB_POOL_MIN and DB_POOL_IDLE_TIMEOUT_MS; refuses an idle timeout above 10 s', () => {
    const c = loadConfig({ APP_ENV: 'local', DB_POOL_MIN: '1', DB_POOL_IDLE_TIMEOUT_MS: '5000' });
    expect({ min: c.dbPoolMin, idle: c.dbPoolIdleTimeoutMs }).toEqual({ min: 1, idle: 5000 });
    expect(() => loadConfig({ APP_ENV: 'local', DB_POOL_IDLE_TIMEOUT_MS: '30000' })).toThrow(
      /DB_POOL_IDLE_TIMEOUT_MS/,
    );
    expect(() => loadConfig({ APP_ENV: 'local', DB_POOL_IDLE_TIMEOUT_MS: '0' })).toThrow(
      ConfigError,
    );
    expect(() => loadConfig({ APP_ENV: 'local', DB_POOL_MIN: '-1' })).toThrow(/DB_POOL_MIN/);
  });

  it('passes min and idleTimeoutMillis to the pg pool PrismaPg builds', () => {
    expect(poolConfig(URL, 'tahub-api', { min: 0, idleTimeoutMillis: 7000 })).toEqual({
      connectionString: URL,
      application_name: 'tahub-api',
      options: '-c TimeZone=UTC',
      min: 0,
      idleTimeoutMillis: 7000,
    });
    expect(poolConfig(URL, 'tahub-worker')).toMatchObject(DEFAULT_POOL);
  });

  it('createDatabase builds a client without connecting (lazy, TC-130)', async () => {
    const db = createDatabase(URL, 'tahub-api', { min: 0, idleTimeoutMillis: 2000 });
    await db.$disconnect();
  });
});
