// T-075 / TC-116: how the measured numbers are judged against P-06.
import { describe, expect, it } from 'vitest';
import { BUDGET, judge, median, scriptBytes } from './lhci-report.mjs';

describe('P-06 budget', () => {
  it('is LCP 2.5 s, INP 200 ms, CLS 0.1', () => {
    expect(BUDGET).toEqual({ lcpMs: 2500, inpMs: 200, cls: 0.1 });
  });

  it('passes values at the limit', () => {
    expect(judge({ lcpMs: 2500, inpMs: 200, cls: 0.1 })).toEqual([]);
  });

  it('names each value over its limit', () => {
    expect(judge({ lcpMs: 2501, inpMs: 201, cls: 0.11 })).toEqual([
      'LCP 2501 ms > 2500 ms',
      'INP 201 ms > 200 ms',
      'CLS 0.110 > 0.1',
    ]);
  });

  it('a value that was not measured is a failure, never a pass', () => {
    expect(judge({ lcpMs: undefined, inpMs: null, cls: Number.NaN })).toEqual([
      'LCP not measured',
      'INP not measured',
      'CLS not measured',
    ]);
  });
});

describe('median of the runs', () => {
  it('takes the middle value, or the mean of the two middle ones', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
  });

  it('is undefined when a run gave no value', () => {
    expect(median([1, undefined, 2])).toBeUndefined();
    expect(median([])).toBeUndefined();
  });
});

describe('script bytes of a load', () => {
  it('adds the transferred size of the script requests only', () => {
    const items = [
      { resourceType: 'Script', transferSize: 100 },
      { resourceType: 'Document', transferSize: 50 },
      { resourceType: 'Script', transferSize: 20 },
    ];
    expect(scriptBytes(items)).toBe(120);
  });
});
