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
//   mail       Mailpit reader (M1.1 onwards)
//   synth      @tahub/synthdata, seeded (E2E_SYNTH_SEED)
import { readFileSync } from 'node:fs';
import { test as base, expect, type Page, type Request } from '@playwright/test';
import { makeUsers, type SynthUser } from '@tahub/synthdata';
import { FlowRecorder, parseContract, writeFlowTrace, type StepId } from '@tahub/workflow-graph';
import { TestClock } from './clock.ts';
import {
  APP_ORIGIN,
  BACKEND_ORIGIN,
  CONTRACT_PATH,
  FLOW_TRACE_DIR,
  MAILPIT_URL,
  STORAGE_ORIGINS,
  SYNTH_SEED,
} from './env.ts';
import { MailpitClient } from './mailpit.ts';
import { checkRequestOrigin, type OriginViolation } from './origin.ts';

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

interface Fixtures {
  flowRecorder: FlowRecorder;
  flowStep: FlowStepFn;
  openApp: (path?: string) => Promise<void>;
  originGuard: { violations: OriginViolation[] };
  clock: TestClock;
  mail: MailpitClient;
  synth: Synth;
}

/** Test title + project, so the three projects write three trace files (writeFlowTrace slugs the title). */
function traceTitle(title: string, project: string): string {
  return `${title} [${project}]`;
}

export const test = base.extend<Fixtures>({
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
    await use(async (path = '/') => {
      await flowStep('INT-012.1', async () => {
        await page.goto(path);
        await page.waitForLoadState('networkidle');
      });
    });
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
    await use(new MailpitClient(MAILPIT_URL));
  },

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
