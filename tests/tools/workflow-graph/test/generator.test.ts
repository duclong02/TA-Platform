// TC-118: workflow graph generator unit tests (fixtures for every status, a deviation,
// a branch, an untested requirement, repeat, extraOperationIds, ambient, x-internal,
// unattributed calls, determinism and every failure rule).
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { generate } from '../src/generate.ts';
import {
  addJUnit,
  addTrace,
  cleanup,
  CLI,
  deviationsOf,
  edit,
  FIXTURE,
  fixtureRepo,
  rules,
  run,
  step,
  stepStatus,
} from './helpers.ts';

afterEach(cleanup);

function readTree(dir: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (d: string, prefix: string): void => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) walk(join(d, e.name), `${prefix}${e.name}/`);
      else out.set(`${prefix}${e.name}`, readFileSync(join(d, e.name), 'utf8'));
    }
  };
  walk(dir, '');
  return out;
}

describe('no evidence', () => {
  it('gives every step UNTESTED, stub badges on external steps, and every requirement red', () => {
    const r = run(FIXTURE);
    expect(r.problems).toEqual([]);
    const steps = r.evaluation?.flows.flatMap((f) => f.steps) ?? [];
    expect(steps.map((s) => s.status)).toEqual(steps.map(() => 'UNTESTED'));
    expect(steps.filter((s) => s.stub).map((s) => s.step.id)).toEqual([
      'INT-001.5',
      'INT-001.6',
      'INT-004.1',
    ]);
    const summary = JSON.parse(r.files.get('summary.json') ?? '{}');
    expect(summary.totals.steps).toEqual({ VERIFIED: 0, DEVIATED: 0, FAILED: 0, UNTESTED: 15 });
    expect(summary.totals.requirementUnits).toEqual({
      total: 6,
      withPassingTc: 0,
      withoutPassingTc: 6,
    });
    expect(summary.gate.pass).toBe(false);
    expect([...r.files.keys()]).toEqual([
      'deviations.md',
      'flows/INT-001.mmd',
      'flows/INT-002.mmd',
      'flows/INT-003.mmd',
      'flows/INT-004.mmd',
      'harness.mmd',
      'index.html',
      'overview.mmd',
      'summary.json',
      'traceability.mmd',
    ]);
  });
});

describe('every status, stub badge, branch and untested requirement', () => {
  function scenario(): ReturnType<typeof run> {
    const root = fixtureRepo();
    addTrace(root, 'TC-001 items @M1.0', [
      step('INT-001.1', ['listItems']),
      step('INT-001.2', ['getItem', 'deleteItem']),
      step('INT-001.3', ['saveItem'], 'failed'),
    ]);
    addJUnit(root, [
      { name: 'TC-003 mail through stub', status: 'passed' },
      { name: 'TC-004 store in sandbox', status: 'passed' },
      { name: 'TC-002 delete', status: 'skipped' },
    ]);
    return run(root);
  }

  it('colours steps VERIFIED, DEVIATED, FAILED and UNTESTED by the spec §4 rules', () => {
    const r = scenario();
    expect(r.problems).toEqual([]);
    expect(stepStatus(r, 'INT-001.1')).toBe('VERIFIED');
    expect(stepStatus(r, 'INT-001.2')).toBe('DEVIATED');
    expect(deviationsOf(r, 'INT-001.2')).toEqual(['extra:deleteItem']);
    expect(stepStatus(r, 'INT-001.3')).toBe('FAILED');
    expect(stepStatus(r, 'INT-001.4')).toBe('UNTESTED');
    const flow = r.evaluation?.flows.find((f) => f.flow.id === 'INT-001');
    expect(flow?.status).toBe('FAILED');
  });

  it('keeps the stub badge until a passing smoke-real TC covers the external step', () => {
    const r = scenario();
    expect(stepStatus(r, 'INT-001.5')).toBe('VERIFIED+stub');
    expect(stepStatus(r, 'INT-001.6')).toBe('VERIFIED');
    expect(r.files.get('flows/INT-001.mmd')).toContain('VERIFIED [stub]');
  });

  it('marks a requirement without a passing TC red in traceability.mmd', () => {
    const r = scenario();
    const tr = r.files.get('traceability.mmd') ?? '';
    expect(tr).toContain('tr__BE_001["BE-001<br/>1/2 units with a passing TC"]:::FAILED');
    expect(tr).toContain('tr__FE_001["FE-001<br/>1/1 units with a passing TC"]:::VERIFIED');
    expect(tr).toContain('tr__BR_002["BR-002<br/>0/1 units with a passing TC"]:::FAILED');
    expect(tr).toContain('tr__BR_001 --> tr__T_001');
    expect(tr).toContain('tr__T_001 --> tr__TC_001');
  });

  it('writes summary.json counts that match the statuses', () => {
    const r = scenario();
    const s = JSON.parse(r.files.get('summary.json') ?? '{}');
    expect(s.totals.steps).toEqual({ VERIFIED: 3, DEVIATED: 1, FAILED: 1, UNTESTED: 10 });
    expect(s.totals.flows).toEqual({ VERIFIED: 0, DEVIATED: 0, FAILED: 1, UNTESTED: 3 });
    expect(s.totals.stubBadges).toBe(2);
    expect(s.totals.deviations).toBe(1);
    expect(s.totals.requirementUnits.withPassingTc).toBe(2);
  });

  it('draws a branch edge dashed and colours it by its TC', () => {
    const root = fixtureRepo();
    addTrace(root, 'TC-001 stale', [
      step('INT-001.2', ['getItem']),
      step('INT-001.3', ['saveItem']),
      step('INT-001.3x', ['saveItem']),
      step('INT-001.2', ['getItem']),
    ]);
    const r = run(root);
    const edges = r.evaluation?.flows[0]?.edges ?? [];
    expect(edges.map((e) => `${e.edge.from}>${e.edge.to}:${e.status}:${e.observed}`)).toEqual([
      'INT-001.3>INT-001.3x:VERIFIED:1',
      'INT-001.3x>INT-001.2:VERIFIED:1',
    ]);
    // the branch step is allowed the operation its contract x-flow-steps names; going back along a branch edge is in order
    expect(stepStatus(r, 'INT-001.3x')).toBe('VERIFIED');
    expect(stepStatus(r, 'INT-001.2')).toBe('VERIFIED');
    const mmd = r.files.get('flows/INT-001.mmd') ?? '';
    expect(mmd).toContain(
      'INT_001__INT_001_3 -.->|"Stale, reload · VERIFIED"| INT_001__INT_001_3x',
    );
    expect(mmd).toContain('linkStyle 5 stroke:#2e7d32');
  });

  it('marks a failed linked TC as FAILED even when a trace passed', () => {
    const root = fixtureRepo();
    addTrace(root, 'TC-005 jobs', [step('INT-002.1', ['pollJob'])]);
    addJUnit(root, [{ name: 'TC-005 jobs', status: 'failed' }]);
    expect(stepStatus(run(root), 'INT-002.1')).toBe('FAILED');
  });
});

describe('deviations', () => {
  it('reports out-of-order steps', () => {
    const root = fixtureRepo();
    addTrace(root, 'TC-001 order', [
      step('INT-001.2', ['getItem']),
      step('INT-001.1', ['listItems']),
    ]);
    const r = run(root);
    expect(deviationsOf(r, 'INT-001.1')).toEqual(['out-of-order:listItems']);
    expect(r.files.get('deviations.md')).toContain(
      '| INT-001.1 | out-of-order | listItems | observed after INT-001.2 |',
    );
  });

  it('reports a missing operation when a browser step passed only in an integration TC (no trace)', () => {
    const root = fixtureRepo();
    addJUnit(root, [{ name: 'TC-007 search', status: 'passed' }]);
    const r = run(root);
    expect(stepStatus(r, 'INT-004.2')).toBe('DEVIATED');
    expect(deviationsOf(r, 'INT-004.2')).toEqual(['missing:searchItems']);
    expect(stepStatus(r, 'INT-004.1')).toBe('VERIFIED+stub');
  });

  it('lists the expected operation order and the observed sequence per flow', () => {
    const root = fixtureRepo();
    addTrace(root, 'TC-001 a', [step('INT-001.1', ['listItems'])]);
    const md = run(root).files.get('deviations.md') ?? '';
    expect(md).toContain(
      'Expected operation order: INT-001.1 listItems → INT-001.2 getItem → INT-001.3 saveItem → INT-001.4 deleteItem',
    );
    expect(md).toContain('- TC-001 a: INT-001.1 [listItems]');
  });
});

describe('repeat: true', () => {
  it('accepts a polling step observed three times, and calls a repeat without the marker extra', () => {
    const root = fixtureRepo();
    addTrace(root, 'TC-005 poll', [
      step('INT-002.1', ['pollJob', 'pollJob', 'pollJob']),
      step('INT-002.2', ['getJob', 'getJob']),
    ]);
    const r = run(root);
    expect(stepStatus(r, 'INT-002.1')).toBe('VERIFIED');
    expect(stepStatus(r, 'INT-002.2')).toBe('DEVIATED');
    expect(deviationsOf(r, 'INT-002.2')).toEqual(['extra:getJob']);
  });
});

describe('extraOperationIds', () => {
  it.each([
    [['loadExtra', 'loadForm'], 'VERIFIED', []],
    [['loadForm'], 'DEVIATED', ['missing:loadExtra']],
    [['loadForm', 'loadExtra', 'getItem'], 'DEVIATED', ['extra:getItem']],
  ])('observed %j gives %s', (ops, status, devs) => {
    const root = fixtureRepo();
    addTrace(root, 'TC-005 form', [step('INT-002.3', ops)]);
    const r = run(root);
    expect(stepStatus(r, 'INT-002.3')).toBe(status);
    expect(deviationsOf(r, 'INT-002.3')).toEqual(devs);
  });
});

describe('ambient: true', () => {
  it('forgives ambient calls inside another step and lists them under "ambient (allowed)"', () => {
    const root = fixtureRepo();
    addTrace(root, 'TC-006 editor', [
      step('INT-003.1', ['getSession']),
      step('INT-003.3', ['getSession', 'openForm', 'listPositions', 'listPositions']),
      step('INT-003.2', ['listPositions']),
    ]);
    const r = run(root);
    expect(stepStatus(r, 'INT-003.3')).toBe('VERIFIED');
    expect(stepStatus(r, 'INT-003.1')).toBe('VERIFIED');
    expect(stepStatus(r, 'INT-003.2')).toBe('VERIFIED');
    const md = r.files.get('deviations.md') ?? '';
    expect(md).toContain(
      'Ambient operations (never "extra" in another step): getSession, listPositions',
    );
    expect(md).toContain('### ambient (allowed)');
    expect(md).toContain('- INT-003.3: getSession × 1 (TC-006 editor)');
    expect(md).toContain('- INT-003.3: listPositions × 2 (TC-006 editor)');
  });

  it("still needs the ambient step's own operation in its own window", () => {
    const root = fixtureRepo();
    addTrace(root, 'TC-006 own', [step('INT-003.1', []), step('INT-003.2', ['getSession'])]);
    const r = run(root);
    expect(deviationsOf(r, 'INT-003.1')).toEqual(['missing:getSession']);
    expect(deviationsOf(r, 'INT-003.2')).toEqual(['missing:listPositions']);
  });

  it('decision #26: an ambient operation observed earlier in the same test satisfies a later step that requires it', () => {
    const root = fixtureRepo();
    addTrace(root, 'TC-006 cached', [
      step('INT-003.3', ['openForm', 'listPositions']),
      step('INT-003.2', []),
    ]);
    const r = run(root);
    expect(deviationsOf(r, 'INT-003.2')).toEqual([]);
    expect(stepStatus(r, 'INT-003.2')).toBe('VERIFIED');
    const md = r.files.get('deviations.md') ?? '';
    expect(md).toContain('### ambient (cached earlier in the same test)');
    expect(md).toContain('- INT-003.2: listPositions (TC-006 cached)');
  });

  it('decision #26: still "missing" when the ambient operation was not observed before the step in that test', () => {
    const root = fixtureRepo();
    // Seen only AFTER the step, and only in ANOTHER test: neither counts.
    addTrace(root, 'TC-006 later', [
      step('INT-003.2', []),
      step('INT-003.3', ['openForm', 'listPositions']),
    ]);
    addTrace(root, 'TC-006 other', [step('INT-003.3', ['openForm', 'listPositions'])]);
    addTrace(root, 'TC-006 alone', [step('INT-003.2', [])]);
    const r = run(root);
    expect(deviationsOf(r, 'INT-003.2')).toEqual([
      'missing:listPositions',
      'missing:listPositions',
    ]);
    expect(stepStatus(r, 'INT-003.2')).toBe('DEVIATED');
  });

  it('decision #26 applies to ambient operations only: a non-ambient operation seen earlier is still required', () => {
    const root = fixtureRepo();
    addTrace(root, 'TC-006 non-ambient', [step('INT-003.3', ['openForm']), step('INT-003.3', [])]);
    expect(deviationsOf(run(root), 'INT-003.3')).toEqual(['missing:openForm']);
  });

  it('does not forgive a non-ambient extra call', () => {
    const root = fixtureRepo();
    addTrace(root, 'TC-006 extra', [step('INT-003.3', ['openForm', 'getSession', 'getItem'])]);
    expect(deviationsOf(run(root), 'INT-003.3')).toEqual(['extra:getItem']);
  });

  it('keeps an ambient call outside any window "unattributed"; strict mode fails the CLI', () => {
    const root = fixtureRepo();
    addTrace(root, 'TC-006 boot', [step('INT-003.3', ['openForm'])], ['getSession', 'runJob']);
    const r = run(root);
    expect(r.evaluation?.unattributed.map((u) => u.operation)).toEqual(['getSession']);
    expect(r.evaluation?.ignoredUnattributed.map((u) => u.operation)).toEqual(['runJob']);
    expect(r.files.get('deviations.md')).toContain(
      '| TC-006 boot | GET /api/v1/session | getSession |',
    );
    const out = join(root, 'out');
    const strict = spawnSync(
      process.execPath,
      [CLI, '--root', root, '--run', 'M1.1', '--out', out],
      { encoding: 'utf8' },
    );
    expect(strict.status).toBe(1);
    expect(strict.stderr).toContain('outside any flowStep window');
    const lax = spawnSync(
      process.execPath,
      [CLI, '--root', root, '--run', 'M1.1', '--out', out, '--no-strict'],
      {
        encoding: 'utf8',
      },
    );
    expect(lax.status).toBe(0);
  });
});

describe('x-internal operations in a browser trace', () => {
  it('are ignored, never "extra", and listed separately', () => {
    const root = fixtureRepo();
    addTrace(root, 'TC-001 internal', [step('INT-001.1', ['listItems', 'runJob'])]);
    const r = run(root);
    expect(stepStatus(r, 'INT-001.1')).toBe('VERIFIED');
    expect(r.files.get('deviations.md')).toContain(
      '### ignored (x-internal)\n\n- INT-001.1: runJob × 1',
    );
  });

  it('reports an unknown API call as extra', () => {
    const root = fixtureRepo();
    addTrace(root, 'TC-001 unknown', [step('INT-001.1', ['listItems', 'nope'])]);
    expect(deviationsOf(run(root), 'INT-001.1')).toEqual(['extra:unknown GET /api/v1/nope']);
  });
});

describe('gate rule (spec §5)', () => {
  it('passes M1.0 only when every M1.0 step and branch is VERIFIED', () => {
    const root = fixtureRepo();
    addTrace(root, 'TC-001 all', [
      step('INT-001.1', ['listItems']),
      step('INT-001.2', ['getItem']),
      step('INT-001.3', ['saveItem']),
      step('INT-001.3x', []),
      step('INT-001.2', ['getItem']),
      step('INT-001.4', ['deleteItem']),
      step('INT-004.2', ['searchItems']),
    ]);
    addJUnit(root, [
      { name: 'TC-003 mail', status: 'passed' },
      { name: 'TC-004 store', status: 'passed' },
      { name: 'TC-007 job', status: 'passed' },
    ]);
    const m10 = run(root, 'M1.0').evaluation?.gate;
    expect(m10?.scope).toEqual(['INT-001', 'INT-004']);
    expect(m10?.reasons).toEqual([]);
    expect(m10?.pass).toBe(true);
    const release = run(root, 'release').evaluation?.gate;
    expect(release?.pass).toBe(false);
    expect(release?.reasons).toContain('INT-001.5 carries a stub badge');
    expect(release?.reasons).toContain('BR-002 has no passing TC');
  });
});

describe('gate scope (decision #29)', () => {
  const allM10 = [
    step('INT-001.1', ['listItems']),
    step('INT-001.2', ['getItem']),
    step('INT-001.3', ['saveItem']),
    step('INT-001.3x', []),
    step('INT-001.2', ['getItem']),
    step('INT-001.4', ['deleteItem']),
    step('INT-004.2', ['searchItems']),
  ];
  const junit = [
    { name: 'TC-003 mail', status: 'passed' as const },
    { name: 'TC-004 store', status: 'passed' as const },
    { name: 'TC-007 job', status: 'passed' as const },
  ];

  it("an edge into a later slice is out of the earlier run's scope, and in scope once both ends are", () => {
    const root = fixtureRepo();
    edit(root, 'docs/requirements/flows.yaml', (t) =>
      t.replace(
        '      - { from: INT-001.3x, to: INT-001.2, label: Reload }',
        '      - { from: INT-001.3x, to: INT-001.2, label: Reload }\n      - { from: INT-001.4, to: INT-002.1, label: Continue later }',
      ),
    );
    edit(root, 'docs/test/TEST_PLAN.md', (t) =>
      t.replace(
        'Covers: BR-002, INT-002.1, INT-002.2, INT-002.3',
        'Covers: BR-002, INT-002.1, INT-002.2, INT-002.3, INT-001.4→INT-002.1',
      ),
    );
    addTrace(root, 'TC-001 all', allM10);
    addJUnit(root, junit);
    const m10 = run(root, 'M1.0').evaluation?.gate;
    expect(m10?.reasons).toEqual([]);
    expect(m10?.pass).toBe(true);
    const m11 = run(root, 'M1.1').evaluation?.gate;
    expect(m11?.reasons).toContain('branch INT-001.4→INT-002.1 is UNTESTED');
  });

  it("a step outside the run's scope never blocks the gate, even when DEVIATED", () => {
    const root = fixtureRepo();
    addTrace(root, 'TC-001 all', allM10);
    addTrace(root, 'TC-005 detail', [step('INT-002.2', ['getJob', 'getItem'])]);
    addJUnit(root, junit);
    const r = run(root, 'M1.0');
    expect(stepStatus(r, 'INT-002.2')).toBe('DEVIATED');
    expect(r.evaluation?.gate.pass).toBe(true);
  });
});

describe('determinism', () => {
  it('gives byte-identical files for the same inputs, including through the CLI', () => {
    const root = fixtureRepo();
    addTrace(root, 'TC-001 x', [step('INT-001.1', ['listItems', 'getSession'])]);
    addJUnit(root, [{ name: 'TC-003 mail', status: 'passed' }]);
    const a = run(root);
    const b = run(root);
    expect([...a.files]).toEqual([...b.files]);
    for (const out of ['a', 'b']) {
      const res = spawnSync(
        process.execPath,
        [CLI, '--root', root, '--run', 'M1.0', '--out', join(root, out)],
        {
          encoding: 'utf8',
        },
      );
      expect(res.status, res.stderr).toBe(0);
    }
    const ta = readTree(join(root, 'a'));
    expect(ta.size).toBe(10);
    expect(ta).toEqual(readTree(join(root, 'b')));
    expect(ta.get('index.html')).toContain('globalThis["mermaid"]');
  });
});

describe('outputs', () => {
  it('renders the harness graph from STATE.md', () => {
    const h = run(FIXTURE).files.get('harness.mmd') ?? '';
    expect(h).toContain('G1["G1 Requirements<br/>PASS · round 2 · 2026-01-02"]:::VERIFIED');
    expect(h).toContain('G4["G4 Release<br/>PENDING · round 0 · –"]:::UNTESTED');
    expect(h).toContain('P3 --> hs__M_M1_0 --> hs__G3M_M1_0');
  });

  it('escapes Mermaid and HTML special characters', () => {
    const root = fixtureRepo();
    edit(root, 'docs/requirements/flows.yaml', (t) =>
      t.replace('"List items"', '"List <items> & \\"more\\""'),
    );
    const r = run(root);
    expect(r.files.get('flows/INT-001.mmd')).toContain(
      'INT-001.1 List #lt;items#gt; #amp; #quot;more#quot;',
    );
    expect(r.files.get('index.html')).toContain('List #lt;items#gt; #amp; #quot;more#quot;');
  });

  it('puts every diagram and deviations.md in a self-contained index.html', () => {
    const html = run(FIXTURE).files.get('index.html') ?? '';
    expect(html.match(/<pre class="mermaid">/g)?.length).toBe(7);
    expect(html).toContain('<section id="deviations">');
    expect(html).not.toMatch(/<script[^>]+src=/);
    expect(html).not.toMatch(/<link[^>]+href=/);
  });
});

describe('failure rules (exit non-zero, nothing written)', () => {
  const cases: [string, string, (t: string) => string, string][] = [
    [
      'duplicate step id',
      'docs/requirements/flows.yaml',
      (t) => t.replace('id: INT-001.2,', 'id: INT-001.1,'),
      'duplicate-step',
    ],
    [
      'step key outside the allowed list',
      'docs/requirements/flows.yaml',
      (t) => t.replace('actor: TA,', 'actor: TA, owner: Admin,'),
      'step-key',
    ],
    [
      'unquoted comma in action',
      'docs/requirements/flows.yaml',
      (t) => t.replace('action: "List items"', 'action: List items, then more'),
      'step-key',
    ],
    [
      'non-boolean repeat',
      'docs/requirements/flows.yaml',
      (t) => t.replace('repeat: true', 'repeat: "yes"'),
      'step-boolean',
    ],
    [
      'non-boolean ambient',
      'docs/requirements/flows.yaml',
      (t) =>
        t.replace('ambient: true, operationId: getSession', 'ambient: 1, operationId: getSession'),
      'step-boolean',
    ],
    [
      'unknown operationId',
      'docs/requirements/flows.yaml',
      (t) => t.replace('operationId: deleteItem', 'operationId: removeItem'),
      'unknown-operationId',
    ],
    [
      'unknown extraOperationIds entry',
      'docs/requirements/flows.yaml',
      (t) => t.replace('[loadExtra]', '[loadExtras]'),
      'unknown-operationId',
    ],
    [
      'empty operationId',
      'docs/requirements/flows.yaml',
      (t) => t.replace('operationId: deleteItem', 'operationId: ""'),
      'empty-operationId',
    ],
    [
      'step in flows.yaml but not in interactions.md',
      'docs/requirements/interactions.md',
      (t) => t.replace('4. FE → BE `deleteItem(id)`.\n', ''),
      'interactions-mismatch',
    ],
    [
      'step in interactions.md but not in flows.yaml',
      'docs/requirements/interactions.md',
      (t) =>
        t.replace('6. BE → STORAGE: store file.', '6. BE → STORAGE: store file.\n7. FE: done.'),
      'interactions-mismatch',
    ],
    [
      'contract operation in no step',
      'contracts/openapi.yaml',
      (t) => t.replace('x-flow-steps: [INT-004.2]', 'x-flow-steps: []'),
      'x-flow-steps',
    ],
    [
      'unknown Covers ID',
      'docs/test/TEST_PLAN.md',
      (t) =>
        t.replace(
          'Covers: INT-004.1, INT-004.2, R-001',
          'Covers: INT-004.1, INT-004.2, R-001, BE-009/AC1',
        ),
      'unknown-covers-id',
    ],
    [
      'requirement without TC',
      'docs/test/TEST_PLAN.md',
      (t) => t.replace('Covers: BR-002, ', 'Covers: '),
      'requirement-without-tc',
    ],
    [
      'branch edge without TC',
      'docs/test/TEST_PLAN.md',
      (t) => t.replace(', INT-001.3x→INT-001.2', ''),
      'branch-without-tc',
    ],
    [
      'missing x-roles',
      'contracts/openapi.yaml',
      (t) => t.replace('      x-roles: [ADMIN, RECRUITER]\n', ''),
      'x-roles',
    ],
  ];

  it.each(cases)('%s', (_name, file, change, rule) => {
    const root = fixtureRepo();
    edit(root, file, change);
    const r = run(root);
    expect(rules(r)).toContain(rule);
    expect(r.files.size).toBe(0);
    const res = spawnSync(
      process.execPath,
      [CLI, '--root', root, '--run', 'M1.0', '--out', join(root, 'out')],
      {
        encoding: 'utf8',
      },
    );
    expect(res.status).toBe(1);
    expect(res.stderr).toContain(`[${rule}]`);
  });

  it('reports an operation that is in no step and not x-internal', () => {
    const root = fixtureRepo();
    edit(root, 'docs/requirements/flows.yaml', (t) =>
      t.replace(
        '{ id: INT-004.2, action: "Search items", from: FE, to: BE, operationId: searchItems }',
        '{ id: INT-004.2, action: "Search items", from: FE, to: FE }',
      ),
    );
    edit(root, 'contracts/openapi.yaml', (t) =>
      t.replace('x-flow-steps: [INT-004.2]', 'x-flow-steps: []'),
    );
    expect(rules(run(root))).toEqual(['operation-without-step']);
  });

  it('flags a stale committed StepId union', () => {
    const root = fixtureRepo();
    const r = generate2(root, "export const STEP_IDS = ['INT-001.1'] as const;\n");
    expect(rules(r)).toEqual(['step-ids-stale']);
  });

  it('in consistency mode exits 0 on a clean fixture and writes nothing', () => {
    const root = fixtureRepo();
    const res = spawnSync(process.execPath, [CLI, '--root', root, '--mode', 'consistency'], {
      encoding: 'utf8',
    });
    expect(res.status).toBe(0);
    expect(res.stdout).toContain('consistency OK');
  });

  it('rejects an unknown run ID with exit code 2', () => {
    const res = spawnSync(process.execPath, [CLI, '--root', FIXTURE, '--run', 'M9'], {
      encoding: 'utf8',
    });
    expect(res.status).toBe(2);
  });
});

describe('flows.planned.yaml twin', () => {
  it('fills operationIds that flows.yaml leaves empty, and fails without it', () => {
    const root = fixtureRepo();
    const flows = join(root, 'docs/requirements/flows.yaml');
    const original = readFileSync(flows, 'utf8');
    edit(root, 'docs/requirements/flows.yaml', (t) =>
      t.replace('operationId: deleteItem', 'operationId: ""'),
    );
    writePlanned(root, original);
    const r = run(root);
    expect(r.problems).toEqual([]);
    expect(JSON.parse(r.files.get('summary.json') ?? '{}').inputs.operationIdsFrom).toEqual([
      'flows.planned.yaml',
      'flows.yaml',
    ]);
    const res = spawnSync(
      process.execPath,
      [CLI, '--root', root, '--mode', 'consistency', '--no-planned'],
      {
        encoding: 'utf8',
      },
    );
    expect(res.status).toBe(1);
    expect(res.stderr).toContain('[empty-operationId] INT-001.4');
  });

  it('fails when the twin differs in more than operation values', () => {
    const root = fixtureRepo();
    const original = readFileSync(join(root, 'docs/requirements/flows.yaml'), 'utf8');
    writePlanned(root, original.replace('"Delete item"', '"Remove item"'));
    expect(rules(run(root))).toEqual(['planned-twin']);
  });

  it('fails when the twin contradicts a filled operationId', () => {
    const root = fixtureRepo();
    const original = readFileSync(join(root, 'docs/requirements/flows.yaml'), 'utf8');
    writePlanned(root, original.replace('operationId: deleteItem', 'operationId: getItem'));
    expect(rules(run(root))).toEqual(['planned-twin']);
  });
});

function writePlanned(root: string, text: string): void {
  writeFileSync(join(root, 'docs/requirements/flows.planned.yaml'), text);
}

function generate2(root: string, stepIds: string): ReturnType<typeof run> {
  writeFileSync(join(root, 'step-ids.ts'), stepIds);
  return generate({ root, run: 'M1.0', mermaidScript: '', paths: { stepIds: 'step-ids.ts' } });
}
