// T-035: the TaskQueue of this process, chosen by QUEUE_ADAPTER (config.ts refuses memory/http/
// faulty in staging and production).
import { Global, Inject, Module, type DynamicModule, type OnModuleDestroy } from '@nestjs/common';
import { JsonLogger } from '../common/logging/json-logger.js';
import type { AppConfig } from '../config/config.js';
import { CloudTasksQueue } from './cloud-tasks-queue.js';
import {
  FaultyQueue,
  HttpQueue,
  InProcessQueue,
  parseQueueFaults,
  type QueueFaults,
} from './in-process-queue.js';
import { EnqueueError, TaskQueue } from './task-queue.js';

/** The worker never enqueues; it gets a queue that refuses, so a wrong call is loud. */
class NoQueue extends TaskQueue {
  readonly kind = 'none';
  enqueueParse(): Promise<void> {
    return Promise.reject(new EnqueueError());
  }
}

export function createQueue(config: AppConfig, logger?: JsonLogger): TaskQueue {
  const backoff = {
    minBackoffMs: config.queueMinBackoffMs,
    maxBackoffMs: config.queueMaxBackoffMs,
    logger,
  };
  switch (config.queueAdapter) {
    case 'memory':
      return new InProcessQueue(backoff);
    case 'http':
      if (config.role === 'worker' || config.parseJobUrl === undefined) return new NoQueue();
      return new HttpQueue(config.parseJobUrl, backoff);
    case 'cloud-tasks':
      if (
        config.role === 'worker' ||
        config.cloudTasksQueue === undefined ||
        config.parseJobUrl === undefined ||
        config.cloudTasksServiceAccount === undefined
      )
        return new NoQueue();
      return new CloudTasksQueue({
        queue: config.cloudTasksQueue,
        targetUrl: config.parseJobUrl,
        serviceAccountEmail: config.cloudTasksServiceAccount,
        apiBaseUrl: config.cloudTasksBaseUrl,
        metadataBaseUrl: config.metadataBaseUrl,
      });
    case 'faulty':
      // T-062; config.ts only allows it with ENABLE_TEST_HOOKS, never in staging/production.
      return new FaultyQueue(backoff, parseQueueFaults(config.queueFaults) as QueueFaults);
  }
}

@Global()
@Module({})
export class QueueModule implements OnModuleDestroy {
  constructor(@Inject(TaskQueue) private readonly queue: TaskQueue) {}

  static forRoot(config: AppConfig): DynamicModule {
    return {
      module: QueueModule,
      providers: [
        {
          provide: TaskQueue,
          inject: [JsonLogger],
          useFactory: (logger: JsonLogger) => createQueue(config, logger),
        },
      ],
      exports: [TaskQueue],
    };
  }

  onModuleDestroy(): void {
    if (this.queue instanceof InProcessQueue || this.queue instanceof HttpQueue) this.queue.close();
  }
}
