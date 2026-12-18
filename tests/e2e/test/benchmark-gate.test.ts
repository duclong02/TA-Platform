// T-064: the synthetic benchmark gate (P-01 thresholds, no metric more than 1 point worse than the
// committed baseline). A deliberately broken parser's report fails it.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { gate } from '../src/benchmark/synthetic.ts';

const report = (rates: Record<string, number>, phoneRecall = 99): Record<string, unknown> => ({
  rates: { phoneOrEmail: 99, nameAndContact: 95, failed: 2, defectOutcomes: 100, ...rates },
  fields: { phone: { precision: 99, recall: phoneRecall } },
});

describe('benchmark gate', () => {
  it('passes a report at the baseline', () => {
    assert.deepEqual(gate(report({}), report({})), []);
  });
  it('fails the P-01 thresholds (a broken parser that finds nothing)', () => {
    const fails = gate(report({ phoneOrEmail: 0, nameAndContact: 0, failed: 100 }), null);
    assert.equal(fails.length, 3);
  });
  it('fails a drop of more than 1 point against the baseline, also for FAILED going up', () => {
    assert.deepEqual(gate(report({}, 98), report({}, 99)), []);
    assert.match(
      gate(report({}, 97.5), report({}, 99)).join(),
      /fields.phone.recall 97.5 vs baseline 99/,
    );
    assert.match(
      gate(report({ failed: 3.5 }), report({})).join(),
      /rates.failed 3.5 vs baseline 2/,
    );
  });
});
