// Clock control through the T-061 test hook: POST /__test/clock on the backend itself (the hook is
// not under /api, so the Worker never forwards it; it exists only with ENABLE_TEST_HOOKS=true and
// APP_ENV local/ci, TC-143). Each process has its own clock (api, later worker and jobs): pass
// every origin a test depends on.

export interface ClockState {
  now: string;
}

export class TestClock {
  private readonly origins: readonly string[];
  private readonly fetchFn: typeof fetch;

  constructor(origins: readonly string[], fetchFn: typeof fetch = fetch) {
    this.origins = origins;
    this.fetchFn = fetchFn;
  }

  private async post(body: Record<string, unknown>): Promise<ClockState> {
    let last: ClockState | undefined;
    for (const origin of this.origins) {
      const res = await this.fetchFn(`${origin}/__test/clock`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        throw new Error(
          `POST ${origin}/__test/clock: HTTP ${res.status} (is ENABLE_TEST_HOOKS=true?)`,
        );
      }
      last = (await res.json()) as ClockState;
    }
    if (!last) throw new Error('TestClock: no origin configured');
    return last;
  }

  /** Freeze every process clock at `at`. */
  set(at: Date | string): Promise<ClockState> {
    return this.post({ now: typeof at === 'string' ? at : at.toISOString() });
  }

  advance(ms: number): Promise<ClockState> {
    return this.post({ advanceMs: ms });
  }

  /** Back to the real time. The fixture calls this after every test that used the clock. */
  reset(): Promise<ClockState> {
    return this.post({ reset: true });
  }
}
