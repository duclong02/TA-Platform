// Harness rules the specs depend on:
// - a retried test must not repeat the previous attempt's data (file bytes, phones, e-mails,
//   users, codes): the backend de-duplicates uploads by SHA-256 and keeps what attempt 1 changed;
// - against a deployed E2E_BASE_URL (staging smoke) Playwright starts no local server.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { attemptId, attemptTag } from '../src/attempt.ts';
import { E2E_DIR, runId } from '../src/env.ts';

describe('per-attempt tags', () => {
  it('is the run id on the first attempt and differs on every retry and repeat', () => {
    assert.equal(attemptTag('run1', { retry: 0, repeatEachIndex: 0 }), 'run1');
    const tags = [
      attemptTag('run1', { retry: 0, repeatEachIndex: 0 }),
      attemptTag('run1', { retry: 1, repeatEachIndex: 0 }),
      attemptTag('run1', { retry: 2, repeatEachIndex: 0 }),
      attemptTag('run1', { retry: 0, repeatEachIndex: 1 }),
      attemptTag('run1', { retry: 1, repeatEachIndex: 1 }),
    ];
    assert.equal(new Set(tags).size, tags.length);
    for (const t of tags) assert.match(t, /^[a-z0-9-]+$/, 'usable in e-mail addresses');
  });
  it('falls back to the run id outside a Playwright test', () => {
    assert.equal(attemptId(), runId());
  });
  it('specs and flow helpers tag their data per attempt, never with the bare run id', () => {
    const specs = readdirSync(join(E2E_DIR, 'specs'), { recursive: true, encoding: 'utf8' })
      .filter((f) => f.endsWith('.ts'))
      .map((f) => join('specs', f));
    assert.ok(specs.length > 10, 'specs found');
    for (const file of [...specs, 'src/review-flows.ts', 'src/users.ts']) {
      const text = readFileSync(join(E2E_DIR, file), 'utf8');
      assert.ok(!/\brunId\b/.test(text), `${file}: use attemptId() (src/attempt.ts)`);
    }
  });
});

/** The webServer entries of playwright.config.ts as a fresh process sees it with `env`. */
function webServers(env: Record<string, string>): { name: string }[] {
  const script = `
    const config = (await import('./playwright.config.ts')).default;
    process.stdout.write(JSON.stringify([config.webServer ?? []].flat().map((s) => ({ name: s.name }))));
  `;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: E2E_DIR,
    env: { ...process.env, E2E_BASE_URL: '', ...env },
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout) as { name: string }[];
}

describe('local web servers', () => {
  const both = [{ name: 'backend' }, { name: 'worker' }];
  it('are started for the local stack, by default or with a loopback E2E_BASE_URL', () => {
    assert.deepEqual(webServers({}), both);
    assert.deepEqual(webServers({ E2E_BASE_URL: 'https://localhost:18787' }), both);
    assert.deepEqual(webServers({ E2E_BASE_URL: 'https://127.0.0.1:18787' }), both);
  });
  it('are not started against a deployed environment', () => {
    assert.deepEqual(webServers({ E2E_BASE_URL: 'https://staging.example.test' }), []);
  });
});
