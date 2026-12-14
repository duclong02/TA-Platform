// TC-008 / P-10 groundwork: the no-email path waits about as long as a recent send took.
import { SendTimeEqualizer } from './auth.service.js';

describe('SendTimeEqualizer', () => {
  it('waits nothing before any send was measured', async () => {
    const e = new SendTimeEqualizer();
    const t = Date.now();
    await e.pad(0);
    expect(Date.now() - t).toBeLessThan(20);
  });

  it('waits the moving average of sends minus the time already spent', async () => {
    const e = new SendTimeEqualizer();
    e.record(120);
    const t = Date.now();
    await e.pad(40);
    const waited = Date.now() - t;
    expect(waited).toBeGreaterThanOrEqual(70);
    expect(waited).toBeLessThan(140);
  });
});
