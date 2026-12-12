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
