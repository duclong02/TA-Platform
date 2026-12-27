// ADR-0012 review 3 (R3-02): the mode comes from the job definition; there is no default.
import { parseMode } from './mode.js';

describe('tahub-ops --mode', () => {
  it('TC-150 (h) knows exactly hourly and refresh', () => {
    expect(parseMode(['--mode=hourly'])).toBe('hourly');
    expect(parseMode(['--mode=refresh'])).toBe('refresh');
  });

  it.each([
    [[]],
    [['--mode=daily']],
    [['--mode=']],
    [['hourly']],
    [['--mode=hourly', '--mode=refresh']],
    [['--mode=refresh', '--force']],
  ])('TC-150 (h) refuses %j', (args) => {
    expect(parseMode(args)).toBeNull();
  });
});
