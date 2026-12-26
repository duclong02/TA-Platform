// Playwright fixtures for every E2E spec (T-011). Import `test` and `expect` from here, never from
// @playwright/test directly, so every test gets:
//   flowStep   the T-004 step tagger, wired to page.on('request'); the trace is written after
//              each test to test-results/flow-trace/ for `pnpm workflow-graph` (spec §3)
//   openApp    the app boot, always inside flowStep('INT-012.1') (TC-129: every test starts there)
//   originGuard  TC-018 harness part: every page request goes to the app origin (or a declared
//              storage origin) and no request to another origin carries a cookie
//   clock      T-061 /__test/clock control, reset after the test. The clock is per process and
//              shared by all workers: specs that move it must run with `test.describe.configure({ mode: 'serial' })`
//              in a project of their own, or with --workers=1
//   mail       captured-mail reader (src/mail.ts; E2E_MAIL_SOURCE test-inbox | mailpit | capture-dir)
//   synth      @tahub/synthdata, seeded (E2E_SYNTH_SEED)
//   adminApi   (worker) () => a request context signed in as the bootstrap Admin, set-up only
//   newUser    invites a user unique to this test and project (src/users.ts) through adminApi
//   signIn     signs the page's browser context in through the real link flow (set-up, no trace)
//   seededTalents (worker) () => the M1.2 talent set (@tahub/synthdata makeE2eTalents), via the API
import { readFileSync } from 'node:fs';
import {
  test as base,
  expect,
  type APIRequestContext,
  type Page,
  type Request,
  type Response,
} from '@playwright/test';
import {
  makeE2eTalents,
  makeUsers,
  type E2eTalent,
  type E2eTalentSet,
  type SynthUser,
} from '@tahub/synthdata';
import { FlowRecorder, parseContract, writeFlowTrace, type StepId } from '@tahub/workflow-graph';
import {
  API,
  ensureUser,
  isResponse,
  signInWithLink,
  type Role,
  type Session,
  type User,
} from './api.ts';
import { TestClock } from './clock.ts';
import {
  APP_ORIGIN,
  BACKEND_ORIGIN,
  CONTRACT_PATH,
  FLOW_TRACE_DIR,
  IGNORE_TLS_ERRORS,
  MAIL_DIR,
  MAIL_SOURCE,
  MAILPIT_URL,
  STORAGE_ORIGINS,
  SYNTH_SEED,
  runId,
} from './env.ts';
import { CaptureDirMailReader, type MailReader } from './mail.ts';
import { MailpitClient } from './mailpit.ts';
import { checkRequestOrigin, type OriginViolation } from './origin.ts';
import { ui } from './ui.ts';
import { BOOTSTRAP_ADMIN, uniqueUser } from './users.ts';
import { createTalent, getCatalogues, type Catalogues, type Talent } from './talents.ts';

export { expect, checkRequestOrigin, type OriginViolation };

/** Parsed once per worker. */
let contract: ReturnType<typeof parseContract> | undefined;
function loadContract(): ReturnType<typeof parseContract> {
  contract ??= parseContract(readFileSync(CONTRACT_PATH, 'utf8'));
  return contract;
}

export type FlowStepFn = <T>(stepId: StepId, fn: () => T | Promise<T>) => Promise<T>;

export interface Synth {
  seed: number;
  users: SynthUser[];
  user(role: SynthUser['role'], status?: SynthUser['status']): SynthUser;
}

/** The configured mail source (E2E_MAIL_SOURCE). */
export function createMailReader(): MailReader {
  return MAIL_SOURCE === 'capture-dir'
    ? new CaptureDirMailReader(MAIL_DIR)
    : new MailpitClient(MAILPIT_URL);
}

interface Fixtures {
  flowRecorder: FlowRecorder;
  flowStep: FlowStepFn;
  /**
   * Boots the app on `path` inside flowStep('INT-012.1'). Default: waits for the getCurrentSession
   * answer (not on /sign-in pages, which make no call) and network idle; use for pages without
   * data calls of their own, e.g. `/`. `untilSession`: returns the
   * getCurrentSession response as soon as it arrives (deep links to pages that load data).
   */
  openApp: (path?: string, opts?: { untilSession?: boolean }) => Promise<Response | undefined>;
  originGuard: { violations: OriginViolation[] };
  clock: TestClock;
  mail: MailReader;
  synth: Synth;
  newUser: (prefix: string, role?: Role) => Promise<User>;
  signIn: (email: string) => Promise<Session>;
}

export interface SeededTalents {
  set: E2eTalentSet;
  catalogues: Catalogues;
  byKey: Map<string, Talent>;
  /** The created talent (id, version, ...) for a fixture talent. */
  created: (t: E2eTalent) => Talent;
}

interface WorkerFixtures {
  /** () => 30 synthetic talents created once per worker through the API (T-021, M1.2 specs). */
  seededTalents: () => Promise<SeededTalents>;
  /** A request context signed in as the bootstrap Admin (set-up only), created on first call. */
  adminApi: () => Promise<APIRequestContext>;
}

/** Test title + project, so the three projects write three trace files (writeFlowTrace slugs the title). */
function traceTitle(title: string, project: string): string {
  return `${title} [${project}]`;
}

export const test = base.extend<Fixtures, WorkerFixtures>({
  flowRecorder: async ({ page }, use, testInfo) => {
    const recorder = new FlowRecorder({
      contract: loadContract(),
      test: traceTitle(
        [...testInfo.titlePath.slice(1), ...testInfo.tags].join(' '),
        testInfo.project.name,
      ),
    });
    const onRequest = (req: Request): void =>
      recorder.recordRequest({ method: req.method(), url: req.url() });
    page.on('request', onRequest);
    await use(recorder);
    page.off('request', onRequest);
    // Written for failed tests as well: a failed step is evidence too (status FAILED).
    const file = writeFlowTrace(recorder.trace(), FLOW_TRACE_DIR);
    await testInfo.attach('flow-trace', { path: file, contentType: 'application/json' });
  },

  flowStep: async ({ flowRecorder }, use) => {
    await use((stepId, fn) => flowRecorder.flowStep(stepId, fn));
  },

  openApp: async ({ page, flowStep }, use) => {
    await use(async (path = '/', opts = {}) =>
      flowStep('INT-012.1', async () => {
        if (opts.untilSession) {
          // The window closes when getCurrentSession has answered, so the page's own data calls
          // that follow (e.g. listUsers on a deep link) land in the next step's window.
          const session = page.waitForResponse(isResponse('GET', `${API}/auth/sessions/current`));
          await page.goto(path, { waitUntil: 'commit' });
          return session;
        }
        // Every page but the sign-in pages asks for the session once on load (T-018); the window
        // waits for the answer and for the page that answer leads to.
        const session = path.startsWith('/sign-in')
          ? undefined
          : page.waitForResponse(isResponse('GET', `${API}/auth/sessions/current`));
        await page.goto(path);
        const answer = await session;
        if (answer?.status() === 200) await expect(ui(page).signOut).toBeVisible();
        // 401 on a protected page: a full-page move to the sign-in page (INT-012.1x). '/health'
        // is the one public page that asks for the session.
        else if (answer?.status() === 401 && path !== '/health')
          await page.waitForURL((url) => url.pathname === '/sign-in');
        // Next's route announcer is added by an effect, so the page on screen has hydrated and a
        // click on a link navigates in the app (a full load would ask for the session again).
        await expect(page.locator('next-route-announcer')).toBeAttached();
        await expect(page.locator('main h1')).toBeVisible();
        return answer;
      }),
    );
  },

  originGuard: [
    async ({ page }, use) => {
      const state = { violations: [] as OriginViolation[] };
      const onRequest = (req: Request): void => {
        const v = checkRequestOrigin(req.url(), req.headers(), APP_ORIGIN, STORAGE_ORIGINS);
        if (v) state.violations.push(v);
      };
      page.on('request', onRequest);
      await use(state);
      page.off('request', onRequest);
      expect(state.violations, 'TC-018: page requests leaving the app origin').toEqual([]);
    },
    { auto: true },
  ],

  // eslint-disable-next-line no-empty-pattern -- Playwright needs the destructuring form
  clock: async ({}, use) => {
    const clock = new TestClock([BACKEND_ORIGIN]);
    let used = false;
    const tracked = new Proxy(clock, {
      get(target, prop, receiver) {
        if (prop === 'set' || prop === 'advance') used = true;
        const v = Reflect.get(target, prop, receiver) as unknown;
        return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v;
      },
    });
    await use(tracked);
    if (used) await clock.reset();
  },

  // eslint-disable-next-line no-empty-pattern -- Playwright needs the destructuring form
  mail: async ({}, use) => {
    await use(createMailReader());
  },

  adminApi: [
    async ({ playwright }, use) => {
      // Lazy: signed in on first use, so a test fails at its own first missing piece (a page, an
      // endpoint) rather than in fixture set-up.
      let ctx: APIRequestContext | undefined;
      let ready: Promise<APIRequestContext> | undefined;
      await use(() => {
        ready ??= (async () => {
          ctx = await playwright.request.newContext({
            baseURL: APP_ORIGIN,
            ignoreHTTPSErrors: IGNORE_TLS_ERRORS,
          });
          await signInWithLink(ctx, createMailReader(), BOOTSTRAP_ADMIN.email);
          return ctx;
        })().catch((e: unknown) => {
          ready = undefined;
          throw e;
        });
        return ready;
      });
      await ctx?.dispose();
    },
    { scope: 'worker' },
  ],

  newUser: async ({ adminApi }, use, testInfo) => {
    await use((prefix, role = 'RECRUITER') =>
      adminApi().then((admin) =>
        ensureUser(admin, uniqueUser(prefix, testInfo.project.name, role)),
      ),
    );
  },

  signIn: async ({ page, mail }, use) => {
    await use((email) => signInWithLink(page.request, mail, email));
  },

  seededTalents: [
    async ({ adminApi }, use, workerInfo) => {
      // Lazy and once per worker: 30 talents tagged with project, worker and run (T-021).
      let ready: Promise<SeededTalents> | undefined;
      await use(() => {
        ready ??= (async () => {
          const admin = await adminApi();
          const catalogues = await getCatalogues(admin);
          const set = makeE2eTalents(
            SYNTH_SEED,
            `${workerInfo.project.name}-w${workerInfo.workerIndex}-${runId()}`,
          );
          const province = catalogues.provinces[0]?.code ?? null;
          const application = {
            positionId: catalogues.positions[0]?.id ?? null,
            statusCode: 'NEW',
            channelCode: catalogues.lists.channel.values.find((v) => !v.hidden)?.code ?? null,
          };
          const byKey = new Map<string, Talent>();
          for (const t of set.all) {
            // The search fixtures and the first 3 filler talents (edited by the specs) also get an
            // application, so the applications group is filled and NEW is a value in use.
            const fixed =
              t === set.nguyenVanA || t === set.duc || set.filler.slice(0, 3).includes(t);
            byKey.set(
              t.key,
              await createTalent(admin, t, {
                provinceCode: province,
                ...(fixed ? { application } : {}),
              }),
            );
          }
          return { set, catalogues, byKey, created: (t: E2eTalent) => byKey.get(t.key) as Talent };
        })().catch((e: unknown) => {
          ready = undefined;
          throw e;
        });
        return ready;
      });
    },
    { scope: 'worker' },
  ],

  // eslint-disable-next-line no-empty-pattern -- Playwright needs the destructuring form
  synth: async ({}, use) => {
    const users = makeUsers(SYNTH_SEED);
    await use({
      seed: SYNTH_SEED,
      users,
      user(role, status = 'active') {
        const u = users.find((x: SynthUser) => x.role === role && x.status === status);
        if (!u) throw new Error(`synthdata has no ${status} ${role}`);
        return u;
      },
    });
  },
});

/** For specs that need the raw page type in helpers. */
export type { Page };
