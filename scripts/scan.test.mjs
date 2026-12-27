// Self-test for scan:deps / scan:image (T-065, TC-112): a known-vulnerable dependency fails the job,
// exceptions are honoured only before their expiry. Offline: uses recorded audit/trivy JSON.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluate, findingsFromPnpmAudit, loadExceptions, today } from './lib/scan.mjs';

const root = resolve(fileURLToPath(import.meta.url), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'scan-test-'));

const audit = {
  advisories: {
    1: {
      github_advisory_id: 'GHSA-test-high-0001',
      cves: ['CVE-2099-0001'],
      module_name: 'left-pad-evil',
      severity: 'high',
      title: 'synthetic high advisory',
      vulnerable_versions: '<2.0.0',
      patched_versions: '>=2.0.0',
    },
    2: {
      github_advisory_id: 'GHSA-test-mod-0002',
      cves: [],
      module_name: 'meh',
      severity: 'moderate',
      title: 'moderate',
    },
  },
};
const auditFile = join(dir, 'audit.json');
writeFileSync(auditFile, JSON.stringify(audit));

function exceptionsFile(expires, scope = 'deps', id = 'GHSA-test-high-0001') {
  const p = join(dir, `ex-${expires}-${scope}.json`);
  writeFileSync(
    p,
    JSON.stringify({ exceptions: [{ id, scope, owner: 'cto', reason: 'test', expires }] }),
  );
  return p;
}
const run = (script, args) =>
  spawnSync(
    process.execPath,
    [join(root, 'scripts', script), ...args, '--report', join(dir, 'r.json')],
    { encoding: 'utf8' },
  );

const future = '2999-01-01';
const past = '2000-01-01';

test('a High advisory with no exception fails the job', () => {
  const r = run('scan-deps.mjs', [
    '--audit-file',
    auditFile,
    '--exceptions',
    join(dir, 'none.json'),
  ]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /FAIL\s+HIGH\s+left-pad-evil/);
});

test('a moderate advisory alone does not fail', () => {
  const only = join(dir, 'mod.json');
  writeFileSync(only, JSON.stringify({ advisories: { 2: audit.advisories[2] } }));
  assert.equal(
    run('scan-deps.mjs', ['--audit-file', only, '--exceptions', join(dir, 'none.json')]).status,
    0,
  );
});

test('an unexpired exception excuses the finding, an expired one does not', () => {
  const ok = run('scan-deps.mjs', [
    '--audit-file',
    auditFile,
    '--exceptions',
    exceptionsFile(future),
  ]);
  assert.equal(ok.status, 0);
  assert.match(ok.stdout, /EXCUSED/);
  const expired = run('scan-deps.mjs', [
    '--audit-file',
    auditFile,
    '--exceptions',
    exceptionsFile(past),
  ]);
  assert.equal(expired.status, 1);
  assert.match(expired.stdout, /EXPIRED exception GHSA-test-high-0001/);
});

test('the expiry day itself is still honoured, the next day is not', () => {
  const ex = [{ id: 'X', scope: 'deps', owner: 'o', reason: 'r', expires: '2026-12-12' }];
  const f = [{ ids: ['X'], pkg: 'p', severity: 'critical' }];
  assert.equal(evaluate(f, ex, 'deps', new Date('2026-12-12T23:59:59Z')).failures.length, 0);
  assert.equal(evaluate(f, ex, 'deps', new Date('2026-12-13T00:00:00Z')).failures.length, 1);
});

test('an exception for the image scope does not excuse a dependency finding', () => {
  const r = run('scan-deps.mjs', [
    '--audit-file',
    auditFile,
    '--exceptions',
    exceptionsFile(future, 'image'),
  ]);
  assert.equal(r.status, 1);
});

test('a malformed exceptions file is an error, not a silent pass', () => {
  const bad = join(dir, 'bad.json');
  writeFileSync(
    bad,
    JSON.stringify({
      exceptions: [{ id: 'X', scope: 'deps', owner: '', reason: 'r', expires: future }],
    }),
  );
  assert.throws(() => loadExceptions(bad), /owner is required/);
  assert.notEqual(run('scan-deps.mjs', ['--audit-file', auditFile, '--exceptions', bad]).status, 0);
});

test('findingsFromPnpmAudit reads GHSA and CVE ids', () => {
  assert.deepEqual(findingsFromPnpmAudit(audit)[0].ids, ['GHSA-test-high-0001', 'CVE-2099-0001']);
  assert.match(today(), /^\d{4}-\d{2}-\d{2}$/);
});

test('scan:image says "skipped: no image yet" and exits 0 when the image does not exist', () => {
  const r = spawnSync(
    process.execPath,
    [join(root, 'scripts', 'scan-image.mjs'), '--', 'tahub-no-such-image:nope'],
    { encoding: 'utf8' },
  );
  assert.equal(r.status, 0);
  assert.match(r.stdout, /skipped: no image yet/);
});

test('scan:image fails on a Critical finding from a recorded Trivy report and honours an image exception', () => {
  const trivy = {
    Results: [
      {
        Target: 'debian',
        Vulnerabilities: [
          {
            VulnerabilityID: 'CVE-2099-9',
            PkgName: 'libx',
            InstalledVersion: '1',
            Severity: 'CRITICAL',
            Title: 't',
            FixedVersion: '2',
          },
        ],
      },
    ],
  };
  const f = join(dir, 'trivy.json');
  writeFileSync(f, JSON.stringify(trivy));
  const args = ['--trivy-file', f];
  assert.equal(run('scan-image.mjs', [...args, '--exceptions', join(dir, 'none.json')]).status, 1);
  assert.equal(
    run('scan-image.mjs', [...args, '--exceptions', exceptionsFile(future, 'image', 'CVE-2099-9')])
      .status,
    0,
  );
  assert.equal(
    run('scan-image.mjs', [...args, '--exceptions', exceptionsFile(past, 'image', 'CVE-2099-9')])
      .status,
    1,
  );
});

test('scan:image reports a High/Critical OS finding with no fixed version but does not block on it (Q-068)', () => {
  const trivy = {
    Results: [
      {
        Target: 'debian',
        Vulnerabilities: [
          {
            VulnerabilityID: 'CVE-2099-7',
            PkgName: 'liby',
            InstalledVersion: '1',
            Severity: 'HIGH',
            Title: 'u',
          },
          {
            VulnerabilityID: 'CVE-2099-8',
            PkgName: 'libz',
            InstalledVersion: '1',
            Severity: 'HIGH',
            Title: 'v',
            FixedVersion: '',
          },
        ],
      },
    ],
  };
  const f = join(dir, 'trivy-unfixed.json');
  writeFileSync(f, JSON.stringify(trivy));
  const r = run('scan-image.mjs', ['--trivy-file', f, '--exceptions', join(dir, 'none.json')]);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /0 blocking, 0 excused, 2 unfixed/);
  assert.match(r.stdout, /UNFIXED HIGH\s+liby@1 CVE-2099-7/);
});

test('a dependency advisory with no patched version still blocks (unfixed rule is image-only)', () => {
  const findings = [{ ids: ['GHSA-x'], pkg: 'a@1', severity: 'high', patched: '' }];
  assert.equal(evaluate(findings, [], 'deps').failures.length, 1);
});

test('scan:image blocks on an embedded secret found by Trivy, with no fixed version (TC-111)', () => {
  const trivy = {
    Results: [
      {
        Target: '/app/apps/backend/.env',
        Class: 'secret',
        Secrets: [
          {
            RuleID: 'aws-access-key-id',
            Category: 'AWS',
            Severity: 'LOW',
            Title: 'AWS Access Key ID',
            StartLine: 3,
          },
        ],
      },
    ],
  };
  const f = join(dir, 'trivy-secret.json');
  writeFileSync(f, JSON.stringify(trivy));
  const r = run('scan-image.mjs', ['--trivy-file', f, '--exceptions', join(dir, 'none.json')]);
  assert.notEqual(r.status, 0);
  assert.match(r.stdout, /1 blocking/);
  assert.match(r.stdout, /secret:aws-access-key-id/);
});
