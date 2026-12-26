// What the E2E stack (and the parser benchmark, which starts `serve.ts backend` itself) hands to
// the backend, and how the shared helpers wait.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { E2E_DIR } from '../src/env.ts';
import { optionalBackendEnv } from '../src/stack/backend-env.ts';

describe('optional backend settings', () => {
  it('passes PHOTO_TOOLS through, so the backend image (no ImageMagick) can use vips', () => {
    assert.deepEqual(optionalBackendEnv({ PHOTO_TOOLS: 'vips' }), { PHOTO_TOOLS: 'vips' });
  });
  it('passes the test parser (T-064) as PARSER_IMPL', () => {
    assert.deepEqual(optionalBackendEnv({ E2E_PARSER_IMPL: 'fixed' }), { PARSER_IMPL: 'fixed' });
  });
  it('adds nothing when unset or empty: the backend keeps its own defaults', () => {
    assert.deepEqual(optionalBackendEnv({}), {});
    assert.deepEqual(optionalBackendEnv({ PHOTO_TOOLS: '', E2E_PARSER_IMPL: '' }), {});
  });
});

/** STORAGE_PUBLIC_ORIGIN and STORAGE_ORIGINS as a fresh process sees them with `env`. */
function storage(env: Record<string, string>): { public: string; allowed: string[] } {
  const script = `
    const e = await import('./src/env.ts');
    process.stdout.write(JSON.stringify({ public: e.STORAGE_PUBLIC_ORIGIN, allowed: e.STORAGE_ORIGINS }));
  `;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: E2E_DIR,
    env: { ...process.env, E2E_BASE_URL: '', E2E_STORAGE_ORIGINS: '', ...env },
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout) as { public: string; allowed: string[] };
}

describe('signed storage URLs', () => {
  it('are HTTPS when the pages are (mixed content)', () => {
    const tls = 'https://127.0.0.1:18443';
    assert.deepEqual(storage({}), { public: tls, allowed: [tls] });
  });
  it('stay plain HTTP on the backend for a plain-HTTP app origin (the parser benchmark)', () => {
    // benchmark/synthetic.ts uploads with Node's fetch, which rejects the self-signed certificate.
    const plain = 'http://127.0.0.1:18990';
    assert.deepEqual(
      storage({ E2E_BASE_URL: 'http://localhost:18991', E2E_BACKEND_PORT: '18990' }),
      {
        public: plain,
        allowed: [plain],
      },
    );
  });
});

describe('shared helpers', () => {
  it('wait for responses and UI states, never for network idle', () => {
    // WebKit's (and full Chrome's) PDF preview keeps the network busy for as long as it is shown.
    const files = readdirSync(join(E2E_DIR, 'src'), { recursive: true, encoding: 'utf8' }).filter(
      (f) => f.endsWith('.ts'),
    );
    for (const f of files) {
      assert.ok(!/'networkidle'/.test(readFileSync(join(E2E_DIR, 'src', f), 'utf8')), `src/${f}`);
    }
  });
});
