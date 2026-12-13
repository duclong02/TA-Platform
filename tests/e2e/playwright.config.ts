// Playwright config for the cross-app E2E suite (T-011; TEST_PLAN §4 E2E row, TC-018 harness part).
// Base URL = the Worker origin (`wrangler dev`, ADR-0008 one origin); the real backend runs behind
// it. Both are started here (webServer) after `pnpm stack:up` has prepared Postgres and the builds.
//
// Projects: desktop-chrome, mobile-chrome (Pixel profile, Chromium), mobile-safari (iPhone profile,
// WebKit, third-party cookies blocked: WebKit's default cookie policy, which Playwright exposes no
// option to loosen, plus the per-test origin guard in src/fixtures.ts).
// Browsers: Playwright's own builds when installed. When the bundled Chromium is missing, the
// Chromium projects use the system Chrome (E2E_CHROME_PATH, default /usr/bin/google-chrome).
// When WebKit is missing, mobile-safari is NOT RUN (left out with a warning), never faked; set
// E2E_REQUIRE_WEBKIT=1 (CI nightly) to keep it in and fail instead.
import { existsSync } from 'node:fs';
import { chromium, defineConfig, devices, webkit, type Project } from '@playwright/test';
import {
  APP_ORIGIN,
  ARTIFACTS_DIR,
  BACKEND_ORIGIN,
  E2E_DIR,
  PLAYWRIGHT_JSON,
  proxySecret,
} from './src/env.ts';

// Generated once in the main process; inherited by both servers and by the workers.
proxySecret();

const SYSTEM_CHROME = process.env.E2E_CHROME_PATH ?? '/usr/bin/google-chrome';

function chromiumLaunch(): { executablePath?: string } {
  if (existsSync(chromium.executablePath())) return {};
  if (existsSync(SYSTEM_CHROME)) return { executablePath: SYSTEM_CHROME };
  return {}; // Playwright reports the missing browser itself
}

const webkitInstalled = existsSync(webkit.executablePath());
const requireWebkit = process.env.E2E_REQUIRE_WEBKIT === '1';

const projects: Project[] = [
  {
    name: 'desktop-chrome',
    use: { ...devices['Desktop Chrome'], launchOptions: chromiumLaunch() },
  },
  {
    name: 'mobile-chrome',
    use: { ...devices['Pixel 7'], launchOptions: chromiumLaunch() },
  },
];
if (webkitInstalled || requireWebkit) {
  projects.push({ name: 'mobile-safari', use: { ...devices['iPhone 15'] } });
} else if (!process.env.TEST_WORKER_INDEX) {
  console.warn(
    'e2e: mobile-safari NOT RUN: Playwright WebKit is not installed (`pnpm --filter @tahub/e2e exec playwright install webkit`)',
  );
}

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
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    locale: 'vi-VN',
    timezoneId: 'Asia/Ho_Chi_Minh',
  },
  projects,
  webServer: [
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
      reuseExistingServer: false,
      timeout: serverTimeout,
      stdout: serverStdout,
      stderr: 'pipe',
      gracefulShutdown: { signal: 'SIGTERM', timeout: 5_000 },
    },
  ],
});
