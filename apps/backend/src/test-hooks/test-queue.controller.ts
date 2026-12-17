// GET /__test/queue (T-062): the deliveries the local queue made (memory, faulty), so a test can
// assert "one delivery, no retry" (TC-142) or "3 attempts" (TC-069). ENABLE_TEST_HOOKS only.
import { Controller, Get, Inject } from '@nestjs/common';
import { RetryingQueue } from '../queue/in-process-queue.js';
import { TaskQueue } from '../queue/task-queue.js';

@Controller('__test')
export class TestQueueController {
  constructor(@Inject(TaskQueue) private readonly queue: TaskQueue) {}

  @Get('queue')
  deliveries(): { kind: string; deliveries: unknown[] } {
    return {
      kind: this.queue.kind,
      deliveries: this.queue instanceof RetryingQueue ? [...this.queue.deliveries] : [],
    };
  }
}
