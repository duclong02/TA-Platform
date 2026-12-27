// T-075 / TC-116: judging the Web Vitals that scripts/lhci.mjs measures.

/** P-06 (approved in Q-053). */
export const BUDGET = Object.freeze({ lcpMs: 2500, inpMs: 200, cls: 0.1 });

const METRICS = [
  { key: 'lcpMs', name: 'LCP', show: (v) => `${Math.round(v)} ms` },
  { key: 'inpMs', name: 'INP', show: (v) => `${Math.round(v)} ms` },
  { key: 'cls', name: 'CLS', show: (v) => v.toFixed(3) },
];

/** The budget lines a screen misses. A value that was not measured is a miss. */
export function judge(values) {
  const problems = [];
  for (const { key, name, show } of METRICS) {
    const value = values[key];
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      problems.push(`${name} not measured`);
    } else if (value > BUDGET[key]) {
      const limit = key === 'cls' ? `${BUDGET[key]}` : `${BUDGET[key]} ms`;
      problems.push(`${name} ${show(value)} > ${limit}`);
    }
  }
  return problems;
}

/** Undefined when there is no run, or a run without a value. */
export function median(values) {
  if (values.length === 0 || values.some((v) => typeof v !== 'number')) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** Transferred bytes of the scripts, from the items of Lighthouse's `network-requests` audit. */
export function scriptBytes(items) {
  return items
    .filter((i) => i.resourceType === 'Script')
    .reduce((sum, i) => sum + (i.transferSize ?? 0), 0);
}
