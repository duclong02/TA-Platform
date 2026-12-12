// pnpm scan:image [-- <image>] — Trivy scan of the backend image (default tahub-backend:local).
// No image yet (Dockerfile arrives with T-010) -> prints "skipped: no image yet" and exits 0.
// Options: --trivy-file <path> evaluate a recorded `trivy image --format json` report (offline self-test)
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluate, findingsFromTrivy, loadExceptions, printResult } from './lib/scan.mjs';

const root = resolve(fileURLToPath(import.meta.url), '..', '..');
const args = process.argv.slice(2).filter((a) => a !== '--');
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const flagValues = new Set(
  ['--exceptions', '--report', '--trivy-file'].map((f) => args.indexOf(f) + 1).filter((i) => i > 0),
);
const image =
  args.find((a, i) => !a.startsWith('--') && !flagValues.has(i)) ?? 'tahub-backend:local';
const exceptionsPath = resolve(root, opt('--exceptions', 'security/scan-exceptions.json'));
const reportPath = resolve(root, opt('--report', 'reports/scan-image.json'));
const trivyFile = opt('--trivy-file');

let report;
if (trivyFile) {
  report = JSON.parse(readFileSync(resolve(trivyFile), 'utf8'));
} else {
  const inspect = spawnSync('docker', ['image', 'inspect', image], { encoding: 'utf8' });
  if (inspect.error || inspect.status !== 0) {
    console.log(`scan:image skipped: no image yet (${image} not found; the Dockerfile is T-010)`);
    process.exit(0);
  }
  const t = spawnSync(
    'trivy',
    [
      'image',
      '--quiet',
      '--format',
      'json',
      '--severity',
      'UNKNOWN,LOW,MEDIUM,HIGH,CRITICAL',
      image,
    ],
    { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 },
  );
  if (t.error || t.status !== 0) {
    console.error(
      `scan:image: trivy failed or is not installed (${t.error?.message ?? `exit ${t.status}`}). Failing closed.`,
    );
    process.exit(2);
  }
  report = JSON.parse(t.stdout);
}

const exceptions = loadExceptions(exceptionsPath);
const result = evaluate(findingsFromTrivy(report), exceptions, 'image');
printResult(`scan:image ${image}`, result);
mkdirSync(dirname(reportPath), { recursive: true });
writeFileSync(
  reportPath,
  JSON.stringify({ scope: 'image', image, date: new Date().toISOString(), ...result }, null, 2) +
    '\n',
);
console.log(`report: ${reportPath}`);
process.exit(result.failures.length ? 1 : 0);
