// One place for the E2E stack settings (T-011). Every value has a local default and an E2E_*
// override, so CI (T-009, compose stack) and a laptop (local Postgres) use the same code.
// All credentials here are local-only synthetic defaults with no value anywhere else.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

/** Repository root (tests/e2e/src -> ../../..). */
export const REPO_ROOT = resolve(here, '../../..');
export const E2E_DIR = resolve(here, '..');

const str = (key: string, fallback: string): string => {
  const v = process.env[key];
  return v === undefined || v.trim() === '' ? fallback : v.trim();
};
const port = (key: string, fallback: number): number => {
  const n = Number(str(key, String(fallback)));
  if (!Number.isInteger(n) || n < 1 || n > 65535) throw new Error(`${key} must be a TCP port`);
  return n;
};

/** Ports chosen away from the dev defaults (8080 backend, 8787 wrangler) so a dev stack can stay up. */
export const BACKEND_PORT = port('E2E_BACKEND_PORT', 18080);
export const WORKER_PORT = port('E2E_WORKER_PORT', 18787);

/** TLS port in front of the backend's storage stand-in (src/stack/tls.ts). */
export const STORAGE_TLS_PORT = port('E2E_STORAGE_TLS_PORT', 18443);

/** The backend, reached directly (test hooks; the "no proxy secret -> 403" check). Never used by pages. */
export const BACKEND_ORIGIN = `http://127.0.0.1:${BACKEND_PORT}`;
/**
 * The Worker origin = the app origin = Playwright's baseURL (ADR-0008: one origin). HTTPS, as
 * deployed: WebKit drops the `Secure` `__Host-` session cookie on http://localhost.
 */
export const APP_ORIGIN = str('E2E_BASE_URL', `https://localhost:${WORKER_PORT}`).replace(
  /\/$/,
  '',
);

/**
 * Origin of the signed storage URLs (the backend's STORAGE_PUBLIC_ORIGIN). 127.0.0.1, not
 * localhost: cookies are scoped by host, not port, and the session cookie must not reach storage.
 */
export const STORAGE_TLS_ORIGIN = `https://127.0.0.1:${STORAGE_TLS_PORT}`;

/** True for the local stack, whose certificates are self-signed (src/stack/tls.ts). */
export function isLoopbackOrigin(origin: string): boolean {
  return ['localhost', '127.0.0.1'].includes(new URL(origin).hostname);
}
/**
 * The stack is started here (web servers, test hooks, database) unless E2E_BASE_URL names a
 * deployed environment (staging smoke).
 */
export const LOCAL_STACK = isLoopbackOrigin(APP_ORIGIN);
/** Certificate errors are ignored on the local stack only; a deployed environment is verified. */
export const IGNORE_TLS_ERRORS = LOCAL_STACK;

/** Admin connection (may create databases): the compose default and the local role tahub/tahub. */
export const PG_ADMIN_URL = str(
  'E2E_PG_ADMIN_URL',
  'postgresql://tahub:tahub@127.0.0.1:5432/postgres',
);
export const E2E_DB_NAME = str('E2E_DB_NAME', 'tahub_e2e');
export function databaseUrl(name = E2E_DB_NAME): string {
  const u = new URL(PG_ADMIN_URL);
  u.pathname = `/${name}`;
  return u.toString();
}

/**
 * Where tests read captured mail (src/mail.ts, E2E_MAIL_SOURCE). The backend always runs with
 * EMAIL_ADAPTER=capture in E2E (T-016); the sources differ only in how the messages are read:
 *   test-inbox   (default) the backend's own Mailpit-compatible inbox at <backend>/__test/mail
 *                (mounted only with ENABLE_TEST_HOOKS=true and the capture adapter, TC-143),
 *                read by MailpitClient. No container needed.
 *   mailpit      a real Mailpit (infra/docker-compose.yml): the backend relays every captured
 *                message over SMTP (CAPTURE_SMTP_URL) and tests read Mailpit's HTTP API.
 *   capture-dir  the backend also writes one JSON file per message into MAIL_DIR (EMAIL_CAPTURE_DIR),
 *                read by CaptureDirMailReader. Works across processes (api, worker, jobs).
 */
export type MailSource = 'test-inbox' | 'mailpit' | 'capture-dir';
export const MAIL_SOURCE: MailSource = (() => {
  const v = str('E2E_MAIL_SOURCE', 'test-inbox');
  if (v !== 'test-inbox' && v !== 'mailpit' && v !== 'capture-dir') {
    throw new Error('E2E_MAIL_SOURCE must be test-inbox, mailpit or capture-dir');
  }
  return v;
})();

/** Mailpit-compatible HTTP API: the backend test inbox (default) or Mailpit's port 8025. */
export const MAILPIT_URL = str(
  'E2E_MAILPIT_URL',
  MAIL_SOURCE === 'mailpit' ? 'http://127.0.0.1:8025' : `${BACKEND_ORIGIN}/__test/mail`,
).replace(/\/$/, '');
/** Mailpit SMTP, given to the backend as CAPTURE_SMTP_URL when E2E_MAIL_SOURCE=mailpit. */
export const MAILPIT_SMTP_URL = str('E2E_MAILPIT_SMTP_URL', 'smtp://127.0.0.1:1025');

/**
 * The backend's STORAGE_PUBLIC_ORIGIN. TLS only when the pages are HTTPS: a plain-HTTP app origin
 * is the parser benchmark, whose Node client would reject the self-signed certificate.
 */
export const STORAGE_PUBLIC_ORIGIN = APP_ORIGIN.startsWith('https:')
  ? STORAGE_TLS_ORIGIN
  : BACKEND_ORIGIN;

/** Origins pages may call besides the app origin: signed storage URLs only (TC-018). Comma list. */
// Default: the origin of the local storage stand-in (T-033). Requests there must still carry no
// cookie (TC-018).
export const STORAGE_ORIGINS: readonly string[] = str('E2E_STORAGE_ORIGINS', STORAGE_PUBLIC_ORIGIN)
  .split(',')
  .map((s) => s.trim())
  .filter((s) => s !== '');

/** Seed for @tahub/synthdata in E2E (TEST_PLAN §7: seeded determinism). */
export const SYNTH_SEED = Number(str('E2E_SYNTH_SEED', '20261213'));

export const BACKEND_MAIN = join(REPO_ROOT, 'apps/backend/dist/main.js');
export const FRONTEND_DIR = join(REPO_ROOT, 'apps/frontend');
export const FRONTEND_OUT_INDEX = join(FRONTEND_DIR, 'out/index.html');
export const CONTRACT_PATH = join(REPO_ROOT, 'contracts/openapi.yaml');

/** Evidence folders read by `pnpm workflow-graph` (its defaults: test-results, test-results/flow-trace). */
export const RESULTS_DIR = join(REPO_ROOT, 'test-results');
export const FLOW_TRACE_DIR = join(RESULTS_DIR, 'flow-trace');
export const PLAYWRIGHT_JSON = join(RESULTS_DIR, 'e2e', 'playwright-report.json');
export const ARTIFACTS_DIR = join(RESULTS_DIR, 'e2e', 'artifacts');
/** Captured mail files (E2E_MAIL_SOURCE=capture-dir); emptied when the E2E backend starts. Git-ignored. */
export const MAIL_DIR = resolve(str('E2E_MAIL_DIR', join(RESULTS_DIR, 'e2e', 'mail')));
/** Cross-worker locks (src/lock.ts); emptied by global setup. */
/** Local storage stand-in of the backend (STORAGE_LOCAL_DIR), so specs can remove a stored CV (TC-090). */
export const STORAGE_DIR = join(RESULTS_DIR, 'e2e', 'storage');

export const LOCK_DIR = join(RESULTS_DIR, 'e2e', 'locks');
/** Backend and Worker output of the run (serve.ts), scanned for personal data (TC-113). */
export const SERVER_LOG_DIR = join(RESULTS_DIR, 'e2e', 'server-logs');
/** Values the security specs planted or saw (TC-113); read by `pnpm security:log-scan`. */
export const CANARY_FILE = join(RESULTS_DIR, 'e2e', 'security', 'canaries.jsonl');

/**
 * Backend limits for the E2E run. The real limits (5 links per email and 20 per IP per hour,
 * BE-002) are proven by the integration TCs (TC-011, TC-012); here every test signs in from the
 * same IP, so they are raised. Clock-dependent rules keep their real values.
 */
export const E2E_RATE_LIMIT_EMAIL_PER_HOUR = '1000';
export const E2E_RATE_LIMIT_IP_PER_HOUR = '10000';

/**
 * One id per `pnpm e2e` run, generated in the Playwright main process and inherited by the
 * workers (like the proxy secret). Users a test creates carry it in their address, so a second
 * run against the same database (without `pnpm stack:up`) does not collide with the first.
 */
export function runId(): string {
  if (!process.env.E2E_RUN_ID) {
    process.env.E2E_RUN_ID = Date.now().toString(36);
  }
  return process.env.E2E_RUN_ID;
}

/** Version the backend reports in getHealth (TC-130: `version` = git SHA). */
export function gitSha(): string {
  const fromEnv = process.env.GIT_SHA?.trim();
  if (fromEnv) return fromEnv;
  try {
    return execFileSync('git', ['rev-parse', '--short=12', 'HEAD'], {
      cwd: REPO_ROOT,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .toString()
      .trim();
  } catch {
    return 'e2e-local';
  }
}

/**
 * The X-Proxy-Auth value shared by the Worker and the backend for one run. Generated once in the
 * Playwright main process and inherited by the web servers and the test workers through the
 * environment. Random per run; never a real secret; never written to the repository.
 */
export function proxySecret(): string {
  if (!process.env.E2E_PROXY_SECRET) {
    process.env.E2E_PROXY_SECRET = `e2e-${randomBytes(24).toString('hex')}`;
  }
  return process.env.E2E_PROXY_SECRET;
}
