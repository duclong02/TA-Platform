import { Module, type DynamicModule } from '@nestjs/common';
import type { AppConfig } from '../config/config.js';
import { TestClockController } from './test-clock.controller.js';

@Module({})
export class TestHooksModule {
  /** Empty (no routes) unless ENABLE_TEST_HOOKS=true; the production build never enables it (TC-143). */
  static forRoot(config: Pick<AppConfig, 'enableTestHooks'>): DynamicModule {
    return {
      module: TestHooksModule,
      controllers: config.enableTestHooks ? [TestClockController] : [],
    };
  }
}
