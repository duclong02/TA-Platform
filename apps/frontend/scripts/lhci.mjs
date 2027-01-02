#!/usr/bin/env node
// T-075 / TC-116, P-06: Web Vitals of the key screens on a mid-range phone profile, LOCAL.
//   pnpm stack:up && pnpm --filter @tahub/frontend lhci [-- --runs 3] [--http2]
// Starts the E2E stack's two servers (static export behind the Worker over HTTPS, real backend),
// signs in, seeds synthetic data, then runs Lighthouse (its default "mobile" preset) as one user
// flow per screen: a cold page load (LCP, CLS, TBT) and a timespan with the screen's main actions
// (INP, CLS). Lighthouse simulates the throttling of the loads and applies it for real (DevTools)
// in the timespans. Loopback only. Exit 1 when a screen misses the budget or was not measured.
// Without --http2 the screens are loaded from the stack as it is (`wrangler dev`, HTTP/1.1); with
// it, through an HTTP/2 front like the deployed edge (scripts/lhci-h2-front.mjs).
// Result: test-results/lhci/summary.json (summary-http2.json).
/* global fetch, Buffer, atob, setTimeout */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFlow } from 'lighthouse';
import puppeteer from 'puppeteer-core';
import { startH2Front } from './lhci-h2-front.mjs';
import { judge, median, scriptBytes } from './lhci-report.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const E2E = join(REPO, 'tests/e2e');
const BACKEND_PORT = Number(process.env.E2E_BACKEND_PORT ?? 18080);
const WORKER_PORT = Number(process.env.E2E_WORKER_PORT ?? 18787);
const BACKEND = `http://127.0.0.1:${BACKEND_PORT}`;
const APP = `https://localhost:${WORKER_PORT}`;
const CV = join(REPO, 'tests/fixtures/synthetic/cv-0000.pdf');

const argRuns = process.argv.indexOf('--runs');
const RUNS = argRuns > 0 ? Number(process.argv[argRuns + 1]) : 3;
const HTTP2 = process.argv.includes('--http2');
const FRONT_PORT = Number(process.env.LHCI_FRONT_PORT ?? 18999);
const PROTOCOL = HTTP2 ? 'HTTP/2 front, as the edge serves it' : 'HTTP/1.1, wrangler dev';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function chromePath() {
  const found = [
    process.env.CHROME_PATH,
    process.env.E2E_CHROME_PATH,
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].find((p) => p && existsSync(p));
  if (!found) throw new Error('no Chrome found: set CHROME_PATH');
  return found;
}

const listening = (port) =>
  new Promise((resolve) => {
    const socket = connect(port, '127.0.0.1');
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => resolve(false));
  });

/** `tmp` receives the servers' temporary files, among them the Worker's certificate. */
async function startStack(tmp) {
  for (const port of [BACKEND_PORT, WORKER_PORT]) {
    if (await listening(port)) throw new Error(`port ${port} is in use: stop the other stack`);
  }
  const env = {
    ...process.env,
    TMPDIR: tmp,
    E2E_PROXY_SECRET: `lhci-${randomBytes(24).toString('hex')}`,
  };
  const servers = ['backend', 'worker'].map((what) =>
    spawn(process.execPath, ['src/stack/serve.ts', what], {
      cwd: E2E,
      env,
      stdio: ['ignore', 'ignore', 'inherit'],
    }),
  );
  const stop = () => servers.forEach((s) => s.exitCode === null && s.kill('SIGTERM'));
  // Also after a crash: a server left behind would keep the ports.
  process.once('exit', () => {
    stop();
    rmSync(tmp, { recursive: true, force: true });
  });
  for (let i = 0; ; i++) {
    if (servers.some((s) => s.exitCode !== null)) {
      stop();
      throw new Error('a server stopped: run `pnpm stack:up` first');
    }
    if ((await listening(BACKEND_PORT)) && (await listening(WORKER_PORT))) return stop;
    if (i > 240) {
      stop();
      throw new Error('the stack did not start within 120 s');
    }
    await sleep(500);
  }
}

/** The first Admin of the E2E stack (tests/e2e/src/users.ts), as the backend was told. */
async function adminEmail() {
  const { BOOTSTRAP_ADMIN } = await import(join(E2E, 'src/users.ts'));
  return BOOTSTRAP_ADMIN.email;
}

/** A same-origin API call from the signed-in page; throws on an unexpected status. */
async function api(page, method, path, body, expected = [200, 201, 202]) {
  const res = await page.evaluate(
    async (m, p, b) => {
      const r = await fetch(`/api/v1${p}`, {
        method: m,
        headers: b ? { 'content-type': 'application/json' } : {},
        body: b ? JSON.stringify(b) : undefined,
      });
      return { status: r.status, text: await r.text() };
    },
    method,
    path,
    body ?? null,
  );
  if (!expected.includes(res.status)) throw new Error(`${method} ${path}: HTTP ${res.status}`);
  return res.text ? JSON.parse(res.text) : undefined;
}

async function signIn(page, email) {
  await page.goto(`${APP}/sign-in`, { waitUntil: 'networkidle0' });
  const since = Date.now() - 1000;
  await api(page, 'POST', '/auth/sign-in-links', { email });
  for (let i = 0; i < 100; i++) {
    const list = await (await fetch(`${BACKEND}/__test/mail/api/v1/messages?limit=20`)).json();
    for (const m of list.messages ?? []) {
      if (Date.parse(m.Created) < since || !m.To.some((t) => t.Address === email)) continue;
      const mail = await (await fetch(`${BACKEND}/__test/mail/api/v1/message/${m.ID}`)).json();
      const token = /\/sign-in\/confirm#t=([A-Za-z0-9._~-]+)/.exec(mail.Text)?.[1];
      if (token) return void (await api(page, 'POST', '/auth/sessions', { token }));
    }
    await sleep(200);
  }
  throw new Error('no sign-in mail');
}

/** A full page of synthetic talents, and two drafts in the review queue. */
async function seed(page) {
  const found = await api(page, 'POST', '/talents/search', {
    q: 'Thử Nghiệm',
    page: 1,
    pageSize: 25,
  });
  for (let i = found.total; i < 30; i++) {
    await api(page, 'POST', '/talents', {
      talent: {
        fullName: `Ứng viên Thử Nghiệm ${i + 1}`,
        headline: 'Chuyên viên phân tích dữ liệu',
        contacts: [{ type: 'email', value: `lhci-${i}@example.test`, isPrimary: true }],
      },
      consent: { source: 'job_portal' },
    });
  }
  const queue = await api(page, 'GET', '/parse-items?status=PARSED&page=1&pageSize=25');
  const bytes = readFileSync(CV);
  // Approving in a run takes a draft out of the queue: one per run, and one to stay.
  for (let i = queue.total; i <= RUNS; i++) {
    const file = Buffer.concat([bytes, Buffer.from(`\n% lhci ${Date.now()}-${i}\n`)]);
    const upload = await api(page, 'POST', '/cv-uploads', {
      kind: 'document',
      files: [{ fileName: 'cv.pdf', mimeType: 'application/pdf', sizeBytes: file.length }],
      consentSource: 'job_portal',
    });
    for (const target of upload.targets) {
      await page.evaluate(
        async (url, headers, b64) => {
          delete headers['content-length'];
          delete headers['Content-Length'];
          const body = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
          const r = await fetch(url, { method: 'PUT', headers, body });
          if (!r.ok) throw new Error(`storage PUT: ${r.status}`);
        },
        target.url,
        target.headers,
        file.toString('base64'),
      );
    }
    const done = await api(page, 'POST', `/cv-uploads/${upload.uploadId}/complete`);
    for (let n = 0; ; n++) {
      const item = await api(page, 'GET', `/parse-items/${done.parseItemId}`);
      if (item.status === 'PARSED') break;
      if (item.status === 'FAILED' || n > 120) throw new Error(`seed CV is ${item.status}`);
      await sleep(500);
    }
  }
}

async function startFront(tmp) {
  const worker = readdirSync(tmp).find((d) => d.startsWith('tahub-e2e-worker-'));
  if (!worker) throw new Error("the Worker's certificate was not found");
  const { selfSignedCert } = await import(join(E2E, 'src/stack/tls.ts'));
  return startH2Front({
    port: FRONT_PORT,
    app: APP,
    ca: readFileSync(join(tmp, worker, 'tls-cert.pem')),
    cert: selfSignedCert(tmp),
  });
}

const byTestId = (id) => `[data-testid="${id}"]`;
const shown = (page, selector) => page.waitForSelector(selector, { visible: true });

/** The key screens of TC-116: what marks them ready, and what TA does on them. */
const SCREENS = [
  {
    name: 'sign-in',
    path: '/sign-in',
    signedOut: true,
    ready: '#sign-in-email',
    async act(page) {
      await page.type('#sign-in-email', 'lhci-nobody@example.test');
      await page.click('form button[type="submit"]');
      await shown(page, byTestId('sign-in-sent'));
    },
  },
  {
    name: 'talent list',
    path: '/talents',
    ready: byTestId('talent-row'),
    async act(page) {
      await page.type(byTestId('talent-search'), 'Thử Nghiệm 1');
      await page.keyboard.press('Enter');
      await shown(page, byTestId('talent-row'));
      await page.select(byTestId('talent-review-filter'), 'checked');
      await shown(page, byTestId('talent-row'));
    },
  },
  {
    name: 'upload',
    path: '/upload',
    ready: byTestId('take-photos'),
    async act(page) {
      await page.select(byTestId('consent-source'), 'other');
      await page.click(byTestId('take-photos'));
      await shown(page, byTestId('photos-cancel'));
      await page.click(byTestId('photos-cancel'));
      await shown(page, byTestId('take-photos'));
    },
  },
  {
    name: 'review queue',
    path: '/review',
    ready: byTestId('review-row'),
    async act(page) {
      await page.click(`${byTestId('review-row')} a`);
      await shown(page, byTestId('review-approve'));
    },
  },
  {
    name: 'review item',
    path: undefined, // the first draft of the queue
    ready: byTestId('review-approve'),
    async act(page) {
      await page.type(byTestId('field-headline'), ' lhci');
      await page.click(byTestId('review-approve'));
      await page.waitForSelector(`${byTestId('review-approved')}, ${byTestId('duplicate-panel')}`);
    },
  },
];

async function measure(page, screen, url) {
  const flow = await startFlow(page, {
    flags: { onlyCategories: ['performance'], logLevel: 'error' },
  });
  await flow.navigate(url);
  await shown(page, screen.ready);
  await flow.startTimespan();
  await screen.act(page);
  await sleep(500);
  await flow.endTimespan();
  const [load, actions] = (await flow.createFlowResult()).steps.map((s) => s.lhr);
  for (const lhr of [load, actions]) {
    if (lhr.runtimeError) throw new Error(`${screen.name}: ${lhr.runtimeError.message}`);
  }
  const value = (lhr, id) => lhr.audits[id]?.numericValue;
  const clsLoad = value(load, 'cumulative-layout-shift');
  const clsActions = value(actions, 'cumulative-layout-shift');
  return {
    lcpMs: value(load, 'largest-contentful-paint'),
    tbtMs: value(load, 'total-blocking-time'),
    inpMs: value(actions, 'interaction-to-next-paint'),
    clsLoad,
    clsActions,
    cls:
      clsLoad === undefined || clsActions === undefined ? undefined : Math.max(clsLoad, clsActions),
    scriptBytes: scriptBytes(load.audits['network-requests']?.details?.items ?? []),
  };
}

async function main() {
  const tmp = mkdtempSync(join(tmpdir(), 'tahub-lhci-'));
  const stop = await startStack(tmp);
  let browser;
  let front;
  try {
    browser = await puppeteer.launch({
      executablePath: chromePath(),
      headless: true,
      // The stack's certificates are self-signed; this browser only ever opens loopback.
      args: [
        '--ignore-certificate-errors',
        '--no-proxy-server',
        '--disable-background-networking',
        '--disable-component-update',
      ],
      acceptInsecureCerts: true,
    });
    const signedIn = await browser.newPage();
    await signIn(signedIn, await adminEmail());
    await seed(signedIn);
    if (HTTP2) front = await startFront(tmp);
    const origin = front?.origin ?? APP;
    const results = [];
    for (const screen of SCREENS) {
      const runs = [];
      for (let run = 0; run < RUNS; run++) {
        const context = screen.signedOut ? await browser.createBrowserContext() : undefined;
        const page = await (context ?? browser).newPage();
        let url = `${origin}${screen.path}`;
        if (!screen.path) {
          const queue = await api(signedIn, 'GET', '/parse-items?status=PARSED&page=1&pageSize=1');
          url = `${origin}/review/item?id=${queue.items[0].id}`;
        }
        runs.push(await measure(page, screen, url));
        await page.close();
        await context?.close();
      }
      const mid = Object.fromEntries(
        Object.keys(runs[0]).map((key) => [key, median(runs.map((r) => r[key]))]),
      );
      results.push({ screen: screen.name, median: mid, problems: judge(mid), runs });
    }
    report(results, await browser.version());
    return results.every((r) => r.problems.length === 0) ? 0 : 1;
  } finally {
    await browser?.close();
    front?.close();
    stop();
    rmSync(tmp, { recursive: true, force: true });
  }
}

function report(results, browser) {
  console.log(`\nLOCAL Web Vitals (not staging): ${PROTOCOL}`);
  console.log(`${browser}, Lighthouse mobile preset,`);
  console.log(`median of ${RUNS} run(s); budget LCP <= 2500 ms, INP <= 200 ms, CLS <= 0.1\n`);
  console.table(
    Object.fromEntries(
      results.map(({ screen, median: m, problems }) => [
        screen,
        {
          'LCP ms': Math.round(m.lcpMs),
          'INP ms': Math.round(m.inpMs),
          'CLS load': m.clsLoad?.toFixed(3),
          'CLS actions': m.clsActions?.toFixed(3),
          'TBT ms': Math.round(m.tbtMs),
          'JS KiB': Math.round(m.scriptBytes / 1024),
          result: problems.join('; ') || 'ok',
        },
      ]),
    ),
  );
  const dir = join(REPO, 'test-results/lhci');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, HTTP2 ? 'summary-http2.json' : 'summary.json'),
    `${JSON.stringify({ label: 'LOCAL', protocol: PROTOCOL, browser, runs: RUNS, results }, null, 2)}\n`,
  );
}

process.exit(await main());
