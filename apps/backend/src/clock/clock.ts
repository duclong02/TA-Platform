/** The only source of "now" for every time rule (T-061). Never call Date.now() in a rule. */
export abstract class Clock {
  abstract now(): Date;
  nowMs(): number {
    return this.now().getTime();
  }
}

export class SystemClock extends Clock {
  now(): Date {
    return new Date();
  }
}

/** Frozen until moved. Used only when ENABLE_TEST_HOOKS=true (never staging or production, TC-143). */
export class TestClock extends Clock {
  private current: number | undefined;

  constructor(start?: Date) {
    super();
    this.current = start?.getTime();
  }

  now(): Date {
    return new Date(this.current ?? Date.now());
  }

  set(at: Date): void {
    this.current = at.getTime();
  }

  advance(ms: number): void {
    this.current = this.nowMs() + ms;
  }

  /** Back to the real time. */
  reset(): void {
    this.current = undefined;
  }
}
