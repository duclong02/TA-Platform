// flowStep(stepId, fn): the E2E step-tagging helper, tested without a browser against the
// real contract (contracts/openapi.yaml). T-011 wires page.on('request') to recordRequest.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, expectTypeOf, it } from 'vitest';
import { FlowRecorder, createFlowStep, writeFlowTrace, type StepId } from '../src/flow-step.ts';
import { parseTrace } from '../src/results.ts';
import { STEP_IDS } from '../src/step-ids.ts';
import { REPO } from './helpers.ts';

const CONTRACT = readFileSync(join(REPO, 'contracts/openapi.yaml'), 'utf8');
const ORIGIN = 'https://tahub-stg.example.test';

function recorder(test = 'TC-015 sign-in @M1.1'): FlowRecorder {
  let t = 0;
  return new FlowRecorder({ contract: CONTRACT, test, now: () => (t += 10) });
}

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('flowStep', () => {
  it('records the API calls made inside the window, mapped to operationIds', async () => {
    const rec = recorder();
    const value = await rec.flowStep('INT-004.1', async () => {
      rec.recordRequest({ method: 'POST', url: `${ORIGIN}/api/v1/talents/search` });
      rec.recordRequest({ method: 'GET', url: `${ORIGIN}/api/v1/auth/sessions/current?x=1` });
      rec.recordRequest({ method: 'GET', url: `${ORIGIN}/_next/static/app.js` });
      rec.recordRequest({ method: 'PUT', url: 'https://storage.example.test/incoming/abc?sig=1' });
      return 42;
    });
    expect(value).toBe(42);
    const t = rec.trace();
    expect(t.steps).toEqual([
      {
        flow: 'INT-004',
        step: 'INT-004.1',
        status: 'passed',
        operations: [
          { method: 'POST', path: '/api/v1/talents/search', operationId: 'listTalents' },
          {
            method: 'GET',
            path: '/api/v1/auth/sessions/current',
            operationId: 'getCurrentSession',
          },
        ],
        test: 'TC-015 sign-in @M1.1',
        durationMs: 10,
      },
    ]);
    expect(t.unattributed).toEqual([]);
  });

  it('prefers a literal path over a template and maps parameters', async () => {
    const rec = recorder();
    await rec.flowStep('INT-004.2', () => {
      rec.recordRequest({ method: 'GET', url: '/api/v1/talents/7b6c' });
      rec.recordRequest({ method: 'PATCH', url: '/api/v1/talents/7b6c' });
      rec.recordRequest({ method: 'POST', url: '/api/v1/internal/parse-jobs' });
      rec.recordRequest({ method: 'GET', url: '/api/v1/not-a-route' });
    });
    expect(rec.trace().steps[0]?.operations.map((o) => o.operationId)).toEqual([
      'getTalent',
      'updateTalent',
      'runParseJob',
      null,
    ]);
  });

  it('records calls outside any window as unattributed', async () => {
    const rec = recorder();
    rec.recordRequest({ method: 'GET', url: '/api/v1/auth/sessions/current' });
    await rec.flowStep('INT-012.1', () => undefined);
    expect(rec.trace().unattributed.map((c) => c.operationId)).toEqual(['getCurrentSession']);
  });

  it('marks the step failed and re-throws when fn throws', async () => {
    const rec = recorder();
    await expect(
      rec.flowStep('INT-001.2', () => {
        rec.recordRequest({ method: 'POST', url: '/api/v1/auth/sign-in-links' });
        throw new Error('assertion failed');
      }),
    ).rejects.toThrow('assertion failed');
    expect(rec.trace().steps[0]).toMatchObject({ step: 'INT-001.2', status: 'failed' });
    expect(rec.trace().steps[0]?.operations[0]?.operationId).toBe('requestSignInLink');
  });

  it('refuses nested steps and unknown step IDs', async () => {
    const rec = recorder();
    await expect(
      rec.flowStep('INT-001.1', () => rec.flowStep('INT-001.2', () => 1)),
    ).rejects.toThrow('steps cannot nest');
    await expect(rec.flowStep('INT-999.1' as StepId, () => 1)).rejects.toThrow('unknown step id');
  });

  it('is type-safe: only flows.yaml step IDs compile, and the result type is kept', async () => {
    const flowStep = createFlowStep(recorder());
    expectTypeOf(flowStep<number>).returns.toEqualTypeOf<Promise<number>>();
    expectTypeOf<'INT-006.6'>().toMatchTypeOf<StepId>();
    expectTypeOf<'INT-999.1'>().not.toMatchTypeOf<StepId>();
    // @ts-expect-error: not a step in flows.yaml
    await expect(flowStep('INT-000.9', () => 1)).rejects.toThrow();
    expect(STEP_IDS).toHaveLength(57);
  });

  it('writes a trace file the generator accepts', async () => {
    const rec = recorder('TC-129 boot @M1.1');
    await rec.flowStep('INT-012.1', () =>
      rec.recordRequest({ method: 'GET', url: '/api/v1/auth/sessions/current' }),
    );
    const dir = mkdtempSync(join(tmpdir(), 'wg-trace-'));
    dirs.push(dir);
    const file = writeFlowTrace(rec.trace(), dir);
    expect(file).toMatch(/tc-129-boot-m1-1-[0-9a-f]{10}\.json$/);
    const problems: { rule: string; detail: string }[] = [];
    expect(parseTrace(JSON.parse(readFileSync(file, 'utf8')), file, problems)).toBeDefined();
    expect(problems).toEqual([]);
  });
});
