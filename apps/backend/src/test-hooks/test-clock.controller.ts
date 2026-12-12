import { BadRequestException, Body, Controller, HttpCode, Inject, Post } from '@nestjs/common';
import { Clock, TestClock } from '../clock/clock.js';

interface ClockBody {
  now?: unknown;
  advanceMs?: unknown;
  reset?: unknown;
}

/**
 * POST /__test/clock — set, advance or reset the process clock. Exists only when
 * ENABLE_TEST_HOOKS=true (see TestHooksModule); never in staging or production (TC-143).
 * Body: exactly one of { now: ISO-8601 } | { advanceMs: number } | { reset: true }.
 * Each process (api, worker, jobs) has its own clock, so tests call every process they use.
 */
@Controller('__test')
export class TestClockController {
  constructor(@Inject(Clock) private readonly clock: Clock) {}

  @Post('clock')
  @HttpCode(200)
  set(@Body() body: ClockBody | undefined): { now: string } {
    if (!(this.clock instanceof TestClock)) throw new BadRequestException('test clock not active');
    const given = ['now', 'advanceMs', 'reset'].filter(
      (k) => body?.[k as keyof ClockBody] !== undefined,
    );
    if (given.length !== 1)
      throw new BadRequestException('send exactly one of now, advanceMs, reset');
    if (body?.now !== undefined) {
      const at = typeof body.now === 'string' ? new Date(body.now) : new Date(NaN);
      if (Number.isNaN(at.getTime()))
        throw new BadRequestException('now must be an ISO-8601 timestamp');
      this.clock.set(at);
    } else if (body?.advanceMs !== undefined) {
      if (typeof body.advanceMs !== 'number' || !Number.isFinite(body.advanceMs)) {
        throw new BadRequestException('advanceMs must be a number');
      }
      this.clock.advance(body.advanceMs);
    } else {
      if (body?.reset !== true) throw new BadRequestException('reset must be true');
      this.clock.reset();
    }
    return { now: this.clock.now().toISOString() };
  }
}
