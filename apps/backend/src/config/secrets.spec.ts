// T-005: secrets come once from the mounted secret file, never from environment variables.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConfigError } from './config.js';
import { checkStorageSecrets, loadSecrets, NO_SECRETS, parseSecrets } from './secrets.js';

const KEY_A = 'a'.repeat(32);
const KEY_B = 'b'.repeat(40);

describe('secrets file', () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'tahub-secrets-'));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('reads the JSON file once into a frozen object', () => {
    const p = join(dir, 'api.json');
    writeFileSync(
      p,
      JSON.stringify({
        proxyAuthKeys: [KEY_A, KEY_B],
        databaseUrl: 'postgresql://u:p@h:5432/db',
        later: 1,
      }),
    );
    const s = loadSecrets(p);
    expect(s).toEqual({ proxyAuthKeys: [KEY_A, KEY_B], databaseUrl: 'postgresql://u:p@h:5432/db' });
    expect(Object.isFrozen(s)).toBe(true);
    expect(Object.isFrozen(s.proxyAuthKeys)).toBe(true);
  });

  it('no file configured = no secrets', () => {
    expect(loadSecrets(undefined)).toBe(NO_SECRETS);
  });

  it('ignores environment variables entirely', () => {
    const before = { ...process.env };
    process.env.DATABASE_URL = 'postgresql://env:env@h/db';
    process.env.PROXY_AUTH_KEYS = KEY_A;
    process.env.proxyAuthKeys = KEY_A;
    try {
      expect(loadSecrets(undefined)).toEqual({ proxyAuthKeys: [], databaseUrl: undefined });
      const p = join(dir, 'empty.json');
      writeFileSync(p, '{}');
      expect(loadSecrets(p)).toEqual({ proxyAuthKeys: [], databaseUrl: undefined });
    } finally {
      process.env = before;
    }
  });

  it.each([
    ['not JSON', 'proxyAuthKeys=abc', /secret file/],
    ['an array', '[]', /secret file/],
    ['three keys', JSON.stringify({ proxyAuthKeys: [KEY_A, KEY_B, KEY_A] }), /proxyAuthKeys/],
    ['a short key', JSON.stringify({ proxyAuthKeys: ['short-secret-value'] }), /proxyAuthKeys/],
    [
      'a bad database URL',
      JSON.stringify({ databaseUrl: 'mysql://secret-db-value' }),
      /databaseUrl/,
    ],
  ])('refuses %s, naming the key but never the value', (_label, text, name) => {
    try {
      parseSecrets(text);
      throw new Error('should have thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(ConfigError);
      expect((e as Error).message).toMatch(name);
      expect((e as Error).message).not.toMatch(/short-secret-value|secret-db-value|abc/);
    }
  });

  it('T-033: reads the R2 key pair, only as a pair; r2 storage needs it', () => {
    const pair = {
      r2AccessKeyId: 'R2KEYID0123456789',
      r2SecretAccessKey: 'r2-secret-value-0123456789',
    };
    expect(parseSecrets(JSON.stringify(pair))).toMatchObject(pair);
    expect(() => parseSecrets(JSON.stringify({ r2AccessKeyId: pair.r2AccessKeyId }))).toThrow(
      /r2AccessKeyId/,
    );
    expect(() => parseSecrets(JSON.stringify({ ...pair, r2SecretAccessKey: 'short' }))).toThrow(
      /r2SecretAccessKey/,
    );
    const cfg = { storageAdapter: 'r2' } as const;
    expect(() => checkStorageSecrets(cfg, NO_SECRETS)).toThrow(/r2AccessKeyId/);
    expect(() => checkStorageSecrets(cfg, parseSecrets(JSON.stringify(pair)))).not.toThrow();
    expect(() =>
      checkStorageSecrets({ ...cfg, storageAdapter: 'local' }, NO_SECRETS),
    ).not.toThrow();
  });

  it('T-053: reads the ops bucket token of the backup jobs, only as a pair', () => {
    const pair = {
      opsR2AccessKeyId: 'OPSKEYID0123456789',
      opsR2SecretAccessKey: 'ops-secret-value-0123456789',
    };
    expect(parseSecrets(JSON.stringify(pair))).toMatchObject(pair);
    expect(() => parseSecrets(JSON.stringify({ opsR2AccessKeyId: pair.opsR2AccessKeyId }))).toThrow(
      /opsR2AccessKeyId/,
    );
  });

  it('T-070: reads the Neon key and the Cloudflare token of the ops job', () => {
    // Synthetic, and written so that the secret scan does not take them for real keys.
    const keys = { neonApiKey: 'n'.repeat(24), cloudflareApiToken: 'c'.repeat(12) };
    expect(parseSecrets(JSON.stringify(keys))).toMatchObject(keys);
    for (const [key, bad] of [
      ['neonApiKey', 'has a space in it'],
      ['neonApiKey', 'short'],
      ['cloudflareApiToken', 'line\nbreak-token'],
      ['cloudflareApiToken', 42],
    ] as const)
      expect(() => parseSecrets(JSON.stringify({ [key]: bad }))).toThrow(key);
  });

  it('an unreadable file is a ConfigError without the path contents', () => {
    expect(() => loadSecrets(join(dir, 'missing.json'))).toThrow(ConfigError);
  });
});
