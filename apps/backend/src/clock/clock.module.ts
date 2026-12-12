import { Global, Module, type DynamicModule } from '@nestjs/common';
import type { AppConfig } from '../config/config.js';
import { Clock, SystemClock, TestClock } from './clock.js';

@Global()
@Module({})
export class ClockModule {
  /** TestClock only when ENABLE_TEST_HOOKS=true (the config loader already refused that in staging/production). */
  static forRoot(config: Pick<AppConfig, 'enableTestHooks'>): DynamicModule {
    return {
      module: ClockModule,
      providers: [
        { provide: Clock, useValue: config.enableTestHooks ? new TestClock() : new SystemClock() },
      ],
      exports: [Clock],
    };
  }
}
