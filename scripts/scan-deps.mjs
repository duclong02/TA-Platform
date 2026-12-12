// pnpm scan:deps — fail on any known High/Critical dependency vulnerability that has no unexpired exception.
// Options: --audit-file <path>  evaluate a recorded `pnpm audit --json` output (offline; used by the self-test)
//          --exceptions <path>  default security/scan-exceptions.json
//          --report <path>      JSON report (CI attaches it as an artifact), default reports/scan-deps.json
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluate, findingsFromPnpmAudit, loadExceptions, printResult } from './lib/scan.mjs';

const root = resolve(fileURLToPath(import.meta.url), '..', '..');
const args = process.argv.slice(2).filter((a) => a !== '--');
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};

const exceptionsPath = resolve(root, opt('--exceptions', 'security/scan-exceptions.json'));
const reportPath = resolve(root, opt('--report', 'reports/scan-deps.json'));
const auditFile = opt('--audit-file');

let audit;
if (auditFile) {
  audit = JSON.parse(readFileSync(resolve(auditFile), 'utf8'));
} else {
  const r = spawnSync('pnpm', ['audit', '--json'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  // pnpm audit exits non-zero when it finds anything, so judge by the output, not the status.
  try {
    audit = JSON.parse(r.stdout);
  } catch {
    console.error(
      'scan:deps could not read the audit result (registry unreachable?). Failing closed.',
    );
    console.error((r.stderr || r.stdout || '').slice(0, 500));
    process.exit(2);
  }
  if (!audit.advisories) {
    console.error('scan:deps: unexpected audit output (no "advisories"). Failing closed.');
    process.exit(2);
  }
}

const exceptions = loadExceptions(exceptionsPath);
const findings = findingsFromPnpmAudit(audit);
const result = evaluate(findings, exceptions, 'deps');
printResult('scan:deps', result);

mkdirSync(dirname(reportPath), { recursive: true });
writeFileSync(
  reportPath,
  JSON.stringify({ scope: 'deps', date: new Date().toISOString(), ...result }, null, 2) + '\n',
);
console.log(`report: ${reportPath}`);
process.exit(result.failures.length ? 1 : 0);
