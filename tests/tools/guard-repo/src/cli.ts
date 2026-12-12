#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { runGuard } from './guard.ts';

// Exit codes: 0 clean, 1 violations found, 2 usage or internal error (the guard could not run).
const USAGE = `guard-repo [--root DIR] [--staged] [--json]
  Checks TC-120: aggregate-schema results, personal-data patterns, unlisted documents, .gitignore.
  exit 0 clean | 1 violations | 2 could not run`;

function main(): number {
  const args = process.argv.slice(2).filter((a, i) => !(a === '--' && i === 0));
  let root: string | undefined;
  let staged = false;
  let json = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string;
    if (a === '--root') root = args[++i];
    else if (a === '--staged') staged = true;
    else if (a === '--json') json = true;
    else if (a === '--help' || a === '-h') {
      console.log(USAGE);
      return 0;
    } else {
      console.error(`guard-repo: unknown argument ${a}\n${USAGE}`);
      return 2;
    }
  }
  if (!root) {
    try {
      root = execFileSync('git', ['rev-parse', '--show-toplevel'], {
        stdio: ['ignore', 'pipe', 'ignore'],
      })
        .toString()
        .trim();
    } catch {
      root = process.cwd();
    }
  }
  const report = runGuard({ root: resolve(root), staged });
  if (json) console.log(JSON.stringify(report, null, 2));
  for (const v of report.violations)
    console.error(`guard-repo: [${v.rule}] ${v.file}${v.line ? `:${v.line}` : ''} ${v.detail}`);
  console.log(
    `guard-repo: ${report.violations.length === 0 ? 'OK' : 'FAILED'} - ${report.filesScanned} files scanned, ${report.resultFilesChecked} benchmark result file(s) checked, ${report.violations.length} violation(s)`,
  );
  return report.violations.length === 0 ? 0 : 1;
}

try {
  process.exit(main());
} catch (err) {
  console.error(`guard-repo: cannot run: ${(err as Error).message}`);
  process.exit(2);
}
