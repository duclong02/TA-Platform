#!/usr/bin/env node
// Long-running servers of the E2E stack, started by Playwright's `webServer` (playwright.config.ts)
// and stopped by it after the run (T-011):
//   node src/stack/serve.ts backend   real backend, apps/backend/dist/main.js, APP_ENV=ci, and
//                                     the TLS terminator for its signed storage URLs
//   node src/stack/serve.ts worker    the edge Worker via `wrangler dev` (HTTPS) in front of it
// Secrets go through temporary files (mode 0600) that are removed on exit: the backend reads only
// its mounted secret file (ADR-0012 round 3), and the Worker reads an --env-file, so the proxy
// secret is never on a command line or in the repository.
import { spawn, type ChildProcess } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  APP_ORIGIN,
  BACKEND_MAIN,
  BACKEND_ORIGIN,
  BACKEND_PORT,
  E2E_RATE_LIMIT_EMAIL_PER_HOUR,
  E2E_RATE_LIMIT_IP_PER_HOUR,
  FRONTEND_DIR,
  FRONTEND_OUT_INDEX,
  MAIL_DIR,
  MAIL_SOURCE,
  MAILPIT_SMTP_URL,
  SERVER_LOG_DIR,
  WORKER_PORT,
  databaseUrl,
  gitSha,
  proxySecret,
  STORAGE_DIR,
  STORAGE_PUBLIC_ORIGIN,
  STORAGE_TLS_ORIGIN,
  STORAGE_TLS_PORT,
} from '../env.ts';
import { BOOTSTRAP_ADMIN } from '../users.ts';
import { optionalBackendEnv } from './backend-env.ts';
import { selfSignedCert, storageTlsProxy } from './tls.ts';

/**
 * Mail for the backend (T-016): always the capture adapter. The default source reads the
 * backend's test inbox (<backend>/__test/mail, needs ENABLE_TEST_HOOKS=true); `mailpit` also relays
 * to a Mailpit container; `capture-dir` also writes JSON files into MAIL_DIR (src/env.ts).
 */
function mailEnv(): Record<string, string> {
  const env: Record<string, string> = { EMAIL_ADAPTER: 'capture' };
  if (MAIL_SOURCE === 'mailpit') env.CAPTURE_SMTP_URL = MAILPIT_SMTP_URL;
  if (MAIL_SOURCE === 'capture-dir') {
    rmSync(MAIL_DIR, { recursive: true, force: true });
    mkdirSync(MAIL_DIR, { recursive: true });
    env.EMAIL_CAPTURE_DIR = MAIL_DIR;
  }
  return env;
}

function fail(message: string): never {
  console.error(`e2e serve: ${message}`);
  process.exit(1);
}

/** Forwards the child's output and keeps a copy in SERVER_LOG_DIR/<what>.log (TC-113 scan). */
function capture(what: string, child: ChildProcess): void {
  mkdirSync(SERVER_LOG_DIR, { recursive: true });
  const file = join(SERVER_LOG_DIR, `${what}.log`);
  writeFileSync(file, '');
  child.stdout?.on('data', (chunk: Buffer) => {
    appendFileSync(file, chunk);
    process.stdout.write(chunk);
  });
  child.stderr?.on('data', (chunk: Buffer) => {
    appendFileSync(file, chunk);
    process.stderr.write(chunk);
  });
}

function run(what: string, child: ChildProcess, cleanup: () => void): void {
  capture(what, child);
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
  if (STORAGE_PUBLIC_ORIGIN === STORAGE_TLS_ORIGIN) {
    const storageTls = storageTlsProxy(selfSignedCert(dir), BACKEND_PORT);
    storageTls.on('error', (e) => fail(`storage TLS port ${STORAGE_TLS_PORT}: ${e.message}`));
    storageTls.listen(STORAGE_TLS_PORT, '127.0.0.1');
  }
  const child = spawn(process.execPath, [BACKEND_MAIN], {
    stdio: ['inherit', 'pipe', 'pipe'],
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
      // T-014: the first Admin (synthetic, @example.test). The only active Admin of the run.
      ADMIN_BOOTSTRAP_EMAIL: BOOTSTRAP_ADMIN.email,
      ADMIN_BOOTSTRAP_NAME: BOOTSTRAP_ADMIN.displayName,
      // See E2E_RATE_LIMIT_* in src/env.ts: the real limits are integration TCs (TC-011, TC-012).
      RATE_LIMIT_EMAIL_PER_HOUR: E2E_RATE_LIMIT_EMAIL_PER_HOUR,
      RATE_LIMIT_IP_PER_HOUR: E2E_RATE_LIMIT_IP_PER_HOUR,
      ...mailEnv(),
      STORAGE_LOCAL_DIR: STORAGE_DIR,
      // Signed upload and preview URLs: the TLS terminator above, when the pages are HTTPS.
      STORAGE_PUBLIC_ORIGIN,
      ...optionalBackendEnv(process.env),
      // The most verbose level, so the TC-113 scan of the captured log sees every line.
      LOG_LEVEL: process.env.E2E_BACKEND_LOG_LEVEL ?? 'debug',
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
  const tls = selfSignedCert(dir);
  const args = [
    'exec',
    'wrangler',
    'dev',
    '--local',
    '--ip',
    '127.0.0.1',
    '--port',
    String(WORKER_PORT),
    '--local-protocol',
    'https',
    '--https-key-path',
    tls.keyPath,
    '--https-cert-path',
    tls.certPath,
    '--env-file',
    envFile,
    '--persist-to',
    join(dir, 'state'),
    '--show-interactive-dev-session=false',
    '--live-reload=false',
  ];
  const child = spawn('pnpm', args, {
    cwd: FRONTEND_DIR,
    stdio: ['inherit', 'pipe', 'pipe'],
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
