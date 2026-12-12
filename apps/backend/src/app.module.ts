import { Module, type DynamicModule } from '@nestjs/common';
import { ClockModule } from './clock/clock.module.js';
import type { AppConfig } from './config/config.js';
import { ConfigModule } from './config/config.module.js';
import { TestHooksModule } from './test-hooks/test-hooks.module.js';

/** Root module. Feature modules (auth, users, talents, ...) are added by later tasks. */
@Module({})
export class AppModule {
  static forRoot(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      imports: [
        ConfigModule.forRoot(config),
        ClockModule.forRoot(config),
        TestHooksModule.forRoot(config),
      ],
    };
  }
}
