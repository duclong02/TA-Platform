// Playwright config for the cross-app E2E suite (T-011; TEST_PLAN §4 E2E row, TC-018 harness part).
// Base URL = the Worker origin (`wrangler dev`, ADR-0008 one origin); the real backend runs behind
// it. Both are started here (webServer) after `pnpm stack:up` has prepared Postgres and the builds.
// The local stack is HTTPS with a self-signed certificate (src/stack/tls.ts), in every project, so
// the `Secure` session cookie takes the same path everywhere.
//
// Projects: desktop-chrome, mobile-chrome (Pixel profile, Chromium), mobile-safari (iPhone profile,
// WebKit, third-party cookies blocked: WebKit's default cookie policy, which Playwright exposes no
// option to loosen, plus the per-test origin guard in src/fixtures.ts).
// Browsers: Playwright's own builds when installed. When the bundled Chromium is missing, the
// Chromium projects use Playwright's browser, else its headless shell (E2E_HEADLESS_SHELL), else the system Chrome (E2E_CHROME_PATH).
// When WebKit is missing, mobile-safari is NOT RUN (left out with a warning), never faked; set
// E2E_REQUIRE_WEBKIT=1 (CI nightly) to keep it in and fail instead.
//
// desktop-chrome-clock (T-013): specs named `*.clock.spec.ts` move the backend clock (T-061), which
// is one clock for every worker; moved while other tests run, it would end their sessions. They
// run in this project only, after all browser projects have finished (`dependencies`), with one
// worker. If a browser project fails, Playwright reports these as "did not run"; run them alone
// with `pnpm e2e -- --project desktop-chrome-clock --no-deps`.
import { existsSync } from 'node:fs';
import { chromium, defineConfig, devices, webkit, type Project } from '@playwright/test';
import {
  APP_ORIGIN,
  ARTIFACTS_DIR,
  BACKEND_ORIGIN,
  E2E_DIR,
  IGNORE_TLS_ERRORS,
  LOCAL_STACK,
  PLAYWRIGHT_JSON,
  proxySecret,
  runId,
} from './src/env.ts';

// Generated once in the main process; inherited by both servers and by the workers.
proxySecret();
runId();

const CLOCK_SPECS = /\.clock\.spec\.ts$/;

/**
 * The command line's --grep / --grep-invert. Playwright does not apply them to projects that run
 * only as a dependency (here: the browser projects, when desktop-chrome-clock is selected), so
 * they are repeated as project-level filters, which always apply.
 */
function cliPattern(flag: string, short?: string): RegExp | undefined {
  const argv = process.argv;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    if (a === flag || (short !== undefined && a === short)) {
      const v = argv[i + 1];
      return v === undefined ? undefined : new RegExp(v);
    }
    if (a.startsWith(`${flag}=`)) return new RegExp(a.slice(flag.length + 1));
  }
  return undefined;
}
const cliGrep = cliPattern('--grep', '-g');
const cliGrepInvert = cliPattern('--grep-invert');
const filters = {
  ...(cliGrep ? { grep: cliGrep } : {}),
  ...(cliGrepInvert ? { grepInvert: cliGrepInvert } : {}),
};

const SYSTEM_CHROME = process.env.E2E_CHROME_PATH ?? '/usr/bin/google-chrome';
// Playwright's headless shell has no built-in PDF viewer; full Chrome's viewer keeps
// PDF frames loading forever, so networkidle never arrives on pages with a CV preview.
const HEADLESS_SHELL = process.env.E2E_HEADLESS_SHELL ?? '/opt/pw-browsers/chromium_headless_shell';

// Playwright's ignoreHTTPSErrors accepts the page's requests, but connections Chromium opens on its
// own still reject the certificate, and workerd logs a handshake error for each. Loopback only.
const chromiumArgs = IGNORE_TLS_ERRORS ? ['--ignore-certificate-errors'] : [];

function chromiumLaunch(): { args: string[]; executablePath?: string } {
  return { args: chromiumArgs, ...chromiumExecutable() };
}

function chromiumExecutable(): { executablePath?: string } {
  if (existsSync(chromium.executablePath())) return {};
  if (process.env.E2E_CHROME_PATH && existsSync(SYSTEM_CHROME))
    return { executablePath: SYSTEM_CHROME };
  if (existsSync(HEADLESS_SHELL)) return { executablePath: HEADLESS_SHELL };
  if (existsSync(SYSTEM_CHROME)) return { executablePath: SYSTEM_CHROME };
  return {}; // Playwright reports the missing browser itself
}

const webkitInstalled = existsSync(webkit.executablePath());
const requireWebkit = process.env.E2E_REQUIRE_WEBKIT === '1';

const projects: Project[] = [
  {
    name: 'desktop-chrome',
    testIgnore: CLOCK_SPECS,
    ...filters,
    use: { ...devices['Desktop Chrome'], launchOptions: chromiumLaunch() },
  },
  {
    name: 'mobile-chrome',
    testIgnore: CLOCK_SPECS,
    ...filters,
    use: { ...devices['Pixel 7'], launchOptions: chromiumLaunch() },
  },
];
if (webkitInstalled || requireWebkit) {
  projects.push({
    name: 'mobile-safari',
    testIgnore: CLOCK_SPECS,
    ...filters,
    use: { ...devices['iPhone 15'] },
  });
} else if (!process.env.TEST_WORKER_INDEX) {
  console.warn(
    'e2e: mobile-safari NOT RUN: Playwright WebKit is not installed (`pnpm --filter @tahub/e2e exec playwright install webkit`)',
  );
}

projects.push({
  name: 'desktop-chrome-clock',
  testMatch: CLOCK_SPECS,
  dependencies: projects.map((p) => p.name as string),
  workers: 1,
  use: { ...devices['Desktop Chrome'], launchOptions: chromiumLaunch() },
});

const chromiumNote = chromiumLaunch().executablePath;
if (chromiumNote && !process.env.TEST_WORKER_INDEX) {
  console.warn(`e2e: Chromium projects use the system browser ${chromiumNote}`);
}

// Server logs: stderr always; stdout (wrangler request lines, backend info logs) with E2E_SERVER_LOGS=1.
const serverStdout = process.env.E2E_SERVER_LOGS === '1' ? 'pipe' : 'ignore';
const serverTimeout = Number(process.env.E2E_SERVER_TIMEOUT_MS ?? 120_000);

export default defineConfig({
  testDir: './specs',
  outputDir: ARTIFACTS_DIR,
  timeout: 30_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['json', { outputFile: PLAYWRIGHT_JSON }]],
  globalSetup: './src/global-setup.ts',
  use: {
    baseURL: APP_ORIGIN,
    ignoreHTTPSErrors: IGNORE_TLS_ERRORS,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    locale: 'vi-VN',
    timezoneId: 'Asia/Ho_Chi_Minh',
  },
  projects,
  // A deployed E2E_BASE_URL (staging smoke) is already running: start nothing locally.
  webServer: !LOCAL_STACK
    ? []
    : [
        {
          name: 'backend',
          command: 'node src/stack/serve.ts backend',
          cwd: E2E_DIR,
          // 403 without the proxy secret still means "up" (Playwright accepts 2xx-403).
          url: `${BACKEND_ORIGIN}/api/v1/health`,
          reuseExistingServer: false,
          timeout: serverTimeout,
          stdout: serverStdout,
          stderr: 'pipe',
          gracefulShutdown: { signal: 'SIGTERM', timeout: 5_000 },
        },
        {
          name: 'worker',
          command: 'node src/stack/serve.ts worker',
          cwd: E2E_DIR,
          url: `${APP_ORIGIN}/api/v1/health`,
          ignoreHTTPSErrors: IGNORE_TLS_ERRORS,
          reuseExistingServer: false,
          timeout: serverTimeout,
          stdout: serverStdout,
          stderr: 'pipe',
          gracefulShutdown: { signal: 'SIGTERM', timeout: 5_000 },
        },
      ],
});
