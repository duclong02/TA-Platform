#!/usr/bin/env node
// pnpm e2e [-- <playwright test args>]   e.g. pnpm e2e -- --grep @smoke --project desktop-chrome
// pnpm passes a literal `--` through to scripts; Playwright would read everything after it as
// file filters, so it is dropped here. Run `pnpm stack:up` first.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { E2E_DIR } from '../env.ts';

const args = process.argv.slice(2).filter((a, i) => !(a === '--' && i === 0));
const cli = join(E2E_DIR, 'node_modules/@playwright/test/cli.js');
const r = spawnSync(
  process.execPath,
  [cli, 'test', '--config', join(E2E_DIR, 'playwright.config.ts'), ...args],
  {
    cwd: E2E_DIR,
    stdio: 'inherit',
  },
);
process.exit(r.status ?? 1);
