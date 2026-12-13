// Parsers for the Markdown inputs: interactions.md, TEST_PLAN.md, requirement files,
// IMPLEMENTATION_PLAN.md and STATE.md. They read the stable line formats those files use.
import type {
  GateRow,
  HarnessState,
  MilestoneRow,
  Problem,
  RequirementUnit,
  TaskDef,
  TestCaseDef,
} from './model.ts';

/** interactions.md: `## INT-nnn Title`, numbered steps `1.` and sub-steps `   - 5x.`. */
export function parseInteractions(text: string): Map<string, string[]> {
  const flows = new Map<string, string[]>();
  let current: string[] | undefined;
  let flowId = '';
  for (const line of text.split(/\r?\n/)) {
    const h = /^## (INT-\d{3})\b/.exec(line);
    if (h) {
      flowId = h[1] as string;
      current = flows.get(flowId) ?? [];
      flows.set(flowId, current);
      continue;
    }
    if (/^#{1,2} /.test(line)) {
      current = undefined;
      continue;
    }
    if (!current) continue;
    const step = /^(\d+)\. /.exec(line) ?? /^\s+- (\d+[a-z])\. /.exec(line);
    if (step) current.push(`${flowId}.${step[1]}`);
  }
  return flows;
}

const UNIT = /^(BR|NFR|BE|FE)-\d{3}(\/AC\d+)?$/;
const RISK = /^R-\d{3}$/;
const STEP = /^INT-\d{3}\.\d+[a-z]?$/;
const EDGE = /^(INT-\d{3}\.\d+[a-z]?)\s*→\s*(INT-\d{3}\.\d+[a-z]?)$/;

/** Splits a `Covers:` value at commas outside parentheses. */
function splitTopLevel(value: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of value) {
    if (ch === '(') depth++;
    if (ch === ')') depth = Math.max(0, depth - 1);
    if (ch === ',' && depth === 0) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim()).filter((s) => s !== '');
}

/**
 * TEST_PLAN §10.1 item 2 grammar. Items in parentheses or marked `(statement)` are
 * descriptive; anything else that is not a known ID form is a problem.
 */
export function parseCovers(value: string, tc: string, problems: Problem[]): string[] {
  const items: string[] = [];
  for (const item of splitTopLevel(value)) {
    if (item.startsWith('(') || /\(statement\)$/.test(item)) continue;
    const edge = EDGE.exec(item);
    if (edge) {
      items.push(`${edge[1]}→${edge[2]}`);
    } else if (UNIT.test(item) || RISK.test(item) || STEP.test(item)) {
      items.push(item);
    } else {
      problems.push({ rule: 'covers-syntax', detail: `${tc}: Covers item "${item}" is not an ID` });
    }
  }
  return items;
}

/** Section 8 test cases plus the slice column of the test case index. */
export function parseTestPlan(
  text: string,
  problems: Problem[],
): { testCases: TestCaseDef[]; slices: Map<string, string> } {
  const lines = text.split(/\r?\n/);
  const testCases: TestCaseDef[] = [];
  const index = new Map<string, string>();
  const slices = new Map<string, string>();
  let current: TestCaseDef | undefined;
  let inExitTable = false;
  for (const line of lines) {
    const head = /^(TC-\d{3}) (.+)$/.exec(line);
    if (head) {
      current = { id: head[1] as string, title: (head[2] as string).trim(), covers: [], level: '' };
      testCases.push(current);
      continue;
    }
    if (/^#/.test(line)) {
      current = undefined;
      inExitTable = /^### 5\.2\b/.test(line);
      continue;
    }
    if (current && line.startsWith('Covers:')) {
      current.covers = parseCovers(line.slice('Covers:'.length), current.id, problems);
      continue;
    }
    if (current && line.startsWith('Level:')) {
      current.level = line.slice('Level:'.length).split('·')[0]?.trim() ?? '';
      continue;
    }
    if (line.trim() === '') current = undefined;
    const row = /^\| (TC-\d{3}) \|.*\| (M1\.\d)\b[^|]*\|\s*$/.exec(line);
    if (row) index.set(row[1] as string, row[2] as string);
    if (inExitTable) {
      const exit = /^\| \*\*(M1\.\d)[^|]*\| ([^|]*) \|/.exec(line);
      if (exit) {
        for (const m of (exit[2] as string).matchAll(/INT-\d{3}(?:\.\d+[a-z]?)?/g)) {
          if (!slices.has(m[0])) slices.set(m[0], exit[1] as string);
        }
      }
    }
  }
  const seen = new Set<string>();
  for (const tc of testCases) {
    if (seen.has(tc.id))
      problems.push({ rule: 'duplicate-tc', detail: `${tc.id} is defined twice in TEST_PLAN.md` });
    seen.add(tc.id);
    const slice = index.get(tc.id);
    if (slice) tc.slice = slice;
  }
  return { testCases, slices };
}

/** BR-/NFR-/R- table rows of REQUIREMENTS.md. */
export function parseRequirementTables(text: string): { units: RequirementUnit[]; ids: string[] } {
  const units: RequirementUnit[] = [];
  const ids: string[] = [];
  for (const m of text.matchAll(/^\| ((?:BR|NFR|R)-\d{3}) \|/gm)) {
    const id = m[1] as string;
    if (ids.includes(id)) continue;
    ids.push(id);
    if (!id.startsWith('R-')) units.push({ unit: id, requirement: id });
  }
  return { units, ids };
}

/** `### BE-nnn` / `### FE-nnn` sections with `- ACn` bullets. */
export function parseRequirementSections(text: string): {
  units: RequirementUnit[];
  ids: string[];
} {
  const units: RequirementUnit[] = [];
  const ids: string[] = [];
  let current = '';
  let acs: string[] = [];
  const flush = (): void => {
    if (current === '') return;
    if (acs.length === 0) units.push({ unit: current, requirement: current });
    for (const ac of acs) units.push({ unit: `${current}/${ac}`, requirement: current });
  };
  for (const line of text.split(/\r?\n/)) {
    const h = /^### ((?:BE|FE)-\d{3})\b/.exec(line);
    if (h) {
      flush();
      current = h[1] as string;
      acs = [];
      ids.push(current);
      continue;
    }
    if (/^#{1,3} /.test(line)) {
      flush();
      current = '';
      acs = [];
      continue;
    }
    const ac = /^- (AC\d+)\b/.exec(line);
    if (current !== '' && ac && !acs.includes(ac[1] as string)) acs.push(ac[1] as string);
  }
  flush();
  return { units, ids };
}

function expandTcList(text: string): string[] {
  const out: string[] = [];
  const re = /TC-(\d{3})(?:\s*(?:\.\.|…|–)\s*TC-(\d{3}))?/g;
  for (const m of text.matchAll(re)) {
    const a = Number(m[1]);
    const b = m[2] ? Number(m[2]) : a;
    for (let n = a; n <= b; n++) out.push(`TC-${String(n).padStart(3, '0')}`);
  }
  return out;
}

/** §4 tasks: `### M1.n ...` headers, `**T-nnn Title**`, `- Verify: ... · TCs: TC-...`. */
export function parsePlanTasks(text: string): TaskDef[] {
  const tasks: TaskDef[] = [];
  let milestone = '';
  let current: TaskDef | undefined;
  for (const line of text.split(/\r?\n/)) {
    const ms = /^### (M1\.\d)\b/.exec(line);
    if (ms) {
      milestone = ms[1] as string;
      current = undefined;
      continue;
    }
    if (/^#{1,3} /.test(line)) {
      milestone = '';
      current = undefined;
      continue;
    }
    if (milestone === '') continue;
    const t = /^\*\*(T-\d{3}) (.+?)\*\*/.exec(line);
    if (t) {
      current = { id: t[1] as string, title: t[2] as string, milestone, tcs: [] };
      tasks.push(current);
      continue;
    }
    const v = /^- Verify:.*TCs:(.*)$/.exec(line);
    if (current && v) current.tcs = [...new Set(expandTcList(v[1] as string))].sort();
  }
  return tasks;
}

function cells(line: string): string[] {
  return line
    .replace(/^\|/, '')
    .replace(/\|\s*$/, '')
    .split('|')
    .map((c) => c.trim());
}

/** STATE.md `## Gates` and `## Milestones` tables. */
export function parseState(text: string): HarnessState {
  const gates: GateRow[] = [];
  const milestones: MilestoneRow[] = [];
  let section = '';
  for (const line of text.split(/\r?\n/)) {
    const h = /^## (.+)$/.exec(line);
    if (h) {
      section = (h[1] as string).trim();
      continue;
    }
    if (!line.startsWith('|') || /^\|\s*-/.test(line)) continue;
    const c = cells(line);
    if (section === 'Gates' && c[0] && c[0] !== 'Gate') {
      const [gate = '', ...rest] = c[0].split(' ');
      gates.push({
        gate,
        name: rest.join(' '),
        status: c[1] ?? '',
        round: c[2] ?? '',
        review: c[3] ?? '',
        date: c[4] ?? '',
      });
    }
    if (section === 'Milestones' && c[0] && c[0] !== 'ID') {
      milestones.push({ id: c[0], name: c[1] ?? '', status: c[2] ?? '', g3m: c[3] ?? '' });
    }
  }
  return { gates, milestones };
}
