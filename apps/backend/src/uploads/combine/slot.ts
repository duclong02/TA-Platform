// One combine at a time per API instance (ADR-0011 round 2: the "low-concurrency path"). A caller
// that waits longer than `waitMs` for the slot gets null (→ 503 SERVICE_UNAVAILABLE, BUSY).
export class Slot {
  private busy = false;
  private readonly waiters: (() => void)[] = [];

  constructor(private readonly waitMs: number) {}

  async acquire(): Promise<(() => void) | null> {
    if (!this.busy) {
      this.busy = true;
      return () => this.release();
    }
    return new Promise((resolve) => {
      let done = false;
      const grant = (): void => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(() => this.release());
      };
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        const i = this.waiters.indexOf(grant);
        if (i >= 0) this.waiters.splice(i, 1);
        resolve(null);
      }, this.waitMs);
      this.waiters.push(grant);
    });
  }

  private release(): void {
    const next = this.waiters.shift();
    if (next)
      next(); // the slot passes on, still busy
    else this.busy = false;
  }
}
