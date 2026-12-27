// Pure parts of the performance scripts (T-055): arguments, percentiles, the P-02 mix and the
// Neon projection.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mixOf, parseArgs, percentile, perfDatabaseUrl } from '../src/perf/lib.ts';
import { project } from '../src/perf/projection.ts';

test('percentile is the nearest rank', () => {
  const values = Array.from({ length: 100 }, (_, i) => 100 - i);
  assert.equal(percentile(values, 50), 50);
  assert.equal(percentile(values, 95), 95);
  assert.equal(percentile([7], 99), 7);
  assert.ok(Number.isNaN(percentile([], 95)));
});

test('arguments: env, numbers, durations, unknown names', () => {
  const a = parseArgs(
    ['--', '--duration', '5m', '--vus', '3', '--idle'],
    ['duration', 'vus', 'idle'],
  );
  assert.equal(a.env, 'local');
  assert.equal(a.seconds('duration', 1), 300);
  assert.equal(a.seconds('warmup', 60), 60);
  assert.equal(a.num('vus', 10), 3);
  assert.equal(a.has('idle'), true);
  assert.throws(() => parseArgs(['--env', 'prod'], []), /local or stg/);
  assert.throws(() => parseArgs(['--vu', '1'], ['vus']), /unknown argument/);
});

test('staging refuses a database URL that looks like production', () => {
  const before = process.env.PERF_DATABASE_URL;
  try {
    process.env.PERF_DATABASE_URL = 'postgresql://u:p@db.example.test/tahub_prod';
    assert.throws(() => perfDatabaseUrl('stg'), /production/);
    delete process.env.PERF_DATABASE_URL;
    assert.throws(() => perfDatabaseUrl('stg'), /PERF_DATABASE_URL/);
  } finally {
    if (before !== undefined) process.env.PERF_DATABASE_URL = before;
  }
});

test('TC-068 mix is P-02: 80 text PDF, 5 DOC/DOCX, 15 scans and photo captures of 100', () => {
  assert.deepEqual(mixOf(100), { text: 80, office: 5, scan: 8, photo: 7 });
  for (const n of [1, 10, 20, 100]) {
    const m = mixOf(n);
    assert.equal(m.text + m.office + m.scan + m.photo, n);
  }
});

test('Neon projection: dumps plus application traffic against the limits', () => {
  const p = project({
    dumpRawBytes: 100 * 2 ** 20,
    egressLimitBytes: 5 * 2 ** 30,
    cuHoursLimit: 100,
    computeUnits: 0.25,
  });
  assert.equal(p.dumps30, 30 * 100 * 2 ** 20);
  assert.equal(p.dumps22, 22 * 100 * 2 ** 20);
  assert.equal(p.appBytes, 750_000_000);
  assert.ok(Math.abs(p.share30 - (p.dumps30 + p.appBytes) / (5 * 2 ** 30)) < 1e-12);
  assert.ok(Math.abs(p.hoursPerDayAtLimit - 100 / 0.25 / 30) < 1e-12);
  assert.ok(Math.abs(p.hoursPerDayAtAlert - 0.7 * p.hoursPerDayAtLimit) < 1e-12);
});
