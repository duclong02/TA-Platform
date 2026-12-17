import { Module, type DynamicModule } from '@nestjs/common';
import type { AppConfig } from '../config/config.js';
import { TestClockController } from './test-clock.controller.js';
import { TestMailController } from './test-mail.controller.js';
import { TestQueueController } from './test-queue.controller.js';

@Module({})
export class TestHooksModule {
  /** Empty (no routes) unless ENABLE_TEST_HOOKS=true; the production build never enables it (TC-143). */
  static forRoot(
    config: Pick<AppConfig, 'enableTestHooks' | 'emailAdapter' | 'role'>,
  ): DynamicModule {
    const controllers = !config.enableTestHooks
      ? []
      : [
          TestClockController,
          TestQueueController,
          ...(config.role === 'api' && config.emailAdapter === 'capture'
            ? [TestMailController]
            : []),
        ];
    return { module: TestHooksModule, controllers };
  }
}
