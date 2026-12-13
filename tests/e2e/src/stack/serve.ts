#!/usr/bin/env node
// Long-running servers of the E2E stack, started by Playwright's `webServer` (playwright.config.ts)
// and stopped by it after the run (T-011):
//   node src/stack/serve.ts backend   real backend, apps/backend/dist/main.js, APP_ENV=ci
//   node src/stack/serve.ts worker    the edge Worker via `wrangler dev` in front of it
// Secrets go through temporary files (mode 0600) that are removed on exit: the backend reads only
// its mounted secret file (ADR-0012 round 3), and the Worker reads an --env-file, so the proxy
// secret is never on a command line or in the repository.
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  APP_ORIGIN,
  BACKEND_MAIN,
  BACKEND_ORIGIN,
  BACKEND_PORT,
  FRONTEND_DIR,
  FRONTEND_OUT_INDEX,
  WORKER_PORT,
  databaseUrl,
  gitSha,
  proxySecret,
} from '../env.ts';

function fail(message: string): never {
  console.error(`e2e serve: ${message}`);
  process.exit(1);
}

function run(what: string, child: ChildProcess, cleanup: () => void): void {
  let stopping = false;
  const stop = (signal: NodeJS.Signals): void => {
    stopping = true;
    if (child.exitCode === null) child.kill(signal);
  };
  process.on('SIGINT', () => stop('SIGINT'));
  process.on('SIGTERM', () => stop('SIGTERM'));
  child.on('exit', (code, signal) => {
    cleanup();
    if (!stopping) console.error(`e2e serve: ${what} exited (${signal ?? code})`);
    process.exit(stopping ? 0 : (code ?? 1));
  });
}

function backend(): void {
  if (!existsSync(BACKEND_MAIN)) fail(`${BACKEND_MAIN} missing: run \`pnpm stack:up\` first`);
  const dir = mkdtempSync(join(tmpdir(), 'tahub-e2e-backend-'));
  const secretsFile = join(dir, 'secrets.json');
  writeFileSync(
    secretsFile,
    JSON.stringify({ proxyAuthKeys: [proxySecret()], databaseUrl: databaseUrl() }),
    { mode: 0o600 },
  );
  const child = spawn(process.execPath, [BACKEND_MAIN], {
    stdio: 'inherit',
    env: {
      PATH: process.env.PATH,
      APP_ENV: 'ci',
      ROLE: 'api',
      PORT: String(BACKEND_PORT),
      SECRETS_FILE: secretsFile,
      FRONTEND_ORIGIN: APP_ORIGIN,
      GIT_SHA: gitSha(),
      // T-061: mounts POST /__test/clock (refused by the backend outside local/ci, TC-143).
      ENABLE_TEST_HOOKS: 'true',
      LOG_LEVEL: process.env.E2E_BACKEND_LOG_LEVEL ?? 'warn',
    },
  });
  run('backend', child, () => rmSync(dir, { recursive: true, force: true }));
}

function worker(): void {
  if (!existsSync(FRONTEND_OUT_INDEX)) {
    fail(`${FRONTEND_OUT_INDEX} missing: run \`pnpm stack:up\` first (static export, ADR-0003)`);
  }
  const dir = mkdtempSync(join(tmpdir(), 'tahub-e2e-worker-'));
  const envFile = join(dir, 'worker.env');
  // Overrides the wrangler.jsonc `vars.API_ORIGIN` (localhost:8080) and supplies the secret that
  // `.dev.vars` would hold for a developer. Loading an --env-file means .dev.vars is not read.
  writeFileSync(envFile, `API_ORIGIN=${BACKEND_ORIGIN}\nPROXY_AUTH_SECRET=${proxySecret()}\n`, {
    mode: 0o600,
  });
  const args = [
    'exec',
    'wrangler',
    'dev',
    '--local',
    '--ip',
    '127.0.0.1',
    '--port',
    String(WORKER_PORT),
    '--env-file',
    envFile,
    '--persist-to',
    join(dir, 'state'),
    '--show-interactive-dev-session=false',
    '--live-reload=false',
  ];
  const child = spawn('pnpm', args, {
    cwd: FRONTEND_DIR,
    stdio: 'inherit',
    detached: true, // own process group, so stop() reaches workerd as well
    env: {
      ...process.env,
      WRANGLER_SEND_METRICS: 'false',
      WRANGLER_HIDE_BANNER: 'true',
      CI: process.env.CI ?? 'true',
    },
  });
  const kill = (signal: NodeJS.Signals): void => {
    if (child.pid !== undefined && child.exitCode === null) {
      try {
        process.kill(-child.pid, signal);
      } catch {
        // already gone
      }
    }
  };
  process.on('SIGINT', () => kill('SIGINT'));
  process.on('SIGTERM', () => kill('SIGTERM'));
  run('worker', child, () => rmSync(dir, { recursive: true, force: true }));
}

const which = process.argv[2];
if (which === 'backend') backend();
else if (which === 'worker') worker();
else fail('usage: serve.ts backend|worker');
