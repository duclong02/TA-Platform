// Input parsers, and TC-119 on the repository itself: flows.yaml, interactions.md,
// openapi.yaml and TEST_PLAN.md stay consistent, and a run without evidence is all UNTESTED.
import { describe, expect, it } from 'vitest';
import { parseCovers, parseInteractions } from '../src/docs.ts';
import { checkOnly, generate } from '../src/generate.ts';
import type { Problem } from '../src/model.ts';
import { isPlaywrightReport, parseJUnit, parsePlaywright } from '../src/results.ts';
import { REPO } from './helpers.ts';

describe('Covers: grammar (TEST_PLAN §10.1 item 2)', () => {
  it('keeps IDs, steps and branch edges and drops descriptive items', () => {
    const problems: Problem[] = [];
    const items = parseCovers(
      ' BE-031/AC1, BE-031 (statement), INT-006.4s, INT-006.4→INT-006.4s, BR-003, (tooling: a, b), R-004',
      'TC-900',
      problems,
    );
    expect(items).toEqual(['BE-031/AC1', 'INT-006.4s', 'INT-006.4→INT-006.4s', 'BR-003', 'R-004']);
    expect(problems).toEqual([]);
    parseCovers('BE-12, something', 'TC-901', problems);
    expect(problems.map((p) => p.detail)).toEqual([
      'TC-901: Covers item "BE-12" is not an ID',
      'TC-901: Covers item "something" is not an ID',
    ]);
  });
});

describe('interactions.md', () => {
  it('reads numbered steps and lettered sub-steps', () => {
    const md = '## INT-001 X\n1. a\n   - 1x. b\n2. c\n## Other\n3. not a step\n';
    expect([...parseInteractions(md)]).toEqual([
      ['INT-001', ['INT-001.1', 'INT-001.1x', 'INT-001.2']],
    ]);
  });
});

describe('test results', () => {
  it('reads JUnit testcases, statuses and TC references', () => {
    const xml = `<testsuite>
      <testcase classname="auth" name="TC-006 &amp; TC-015 link"/>
      <testcase classname="auth" name="TC-003 refused"><failure message="x"/></testcase>
      <testcase classname="smoke" name="TC-093 storage @smoke-real"><skipped/></testcase>
    </testsuite>`;
    expect(
      parseJUnit(xml, 'r.xml').map((r) => [r.title, r.status, r.tcs.join(' '), r.realSmoke]),
    ).toEqual([
      ['auth › TC-006 & TC-015 link', 'passed', 'TC-006 TC-015', false],
      ['auth › TC-003 refused', 'failed', 'TC-003', false],
      ['smoke › TC-093 storage @smoke-real', 'skipped', 'TC-093', true],
    ]);
  });

  it('reads a Playwright JSON report', () => {
    const report = {
      suites: [
        {
          title: 'sign-in.spec.ts',
          specs: [
            {
              title: 'TC-015 sign in',
              tags: ['@M1.1'],
              tests: [{ status: 'expected' }, { status: 'unexpected' }],
            },
          ],
          suites: [
            { title: 'nested', specs: [{ title: 'TC-016 flaky', tests: [{ status: 'flaky' }] }] },
          ],
        },
      ],
    };
    expect(isPlaywrightReport(report)).toBe(true);
    expect(parsePlaywright(report, 'pw.json').map((r) => [r.title, r.status])).toEqual([
      ['sign-in.spec.ts › TC-015 sign in › @M1.1', 'passed'],
      ['sign-in.spec.ts › TC-015 sign in › @M1.1', 'failed'],
      ['sign-in.spec.ts › nested › TC-016 flaky', 'passed'],
    ]);
  });
});

describe('TC-119 on the repository', () => {
  const paths = { results: 'no-such-dir/results', traces: 'no-such-dir/traces' };

  it('finds no consistency error (warnings allowed)', () => {
    const problems = checkOnly({ root: REPO, paths });
    expect(problems.filter((p) => !p.warning)).toEqual([]);
  });

  it('gives all-UNTESTED graphs for every flow when no test has run', () => {
    const r = generate({ root: REPO, paths, run: 'M1.0', mermaidScript: '' });
    expect(r.problems).toEqual([]);
    const s = JSON.parse(r.files.get('summary.json') ?? '{}');
    expect(s.inputs).toMatchObject({ flows: 14, steps: 57, branchEdges: 28 });
    expect(s.totals.steps).toEqual({ VERIFIED: 0, DEVIATED: 0, FAILED: 0, UNTESTED: 57 });
    expect(s.totals.branchEdges.UNTESTED).toBe(28);
    expect(s.totals.requirementUnits.total).toBe(125);
    expect(s.ambientOperations).toEqual([
      'getCurrentSession',
      'listPositions',
      'listProvinces',
      'listValueLists',
    ]);
    expect([...r.files.keys()].filter((k) => k.startsWith('flows/'))).toHaveLength(14);
  });
});
