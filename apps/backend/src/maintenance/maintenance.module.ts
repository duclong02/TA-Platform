// T-041: the worker serves runMaintenance; the api mounts only the test hook, and only with
// ENABLE_TEST_HOOKS.
import { Module, type DynamicModule } from '@nestjs/common';
import type { AppConfig } from '../config/config.js';
import { UsageSizesModule } from '../usage/usage-sizes.module.js';
import { MaintenanceController, TestMaintenanceController } from './maintenance.controller.js';
import { MaintenanceService } from './maintenance.service.js';

@Module({})
export class MaintenanceModule {
  static forRoot(config: Pick<AppConfig, 'role' | 'enableTestHooks'>): DynamicModule {
    const controllers =
      config.role === 'worker'
        ? [MaintenanceController, ...(config.enableTestHooks ? [TestMaintenanceController] : [])]
        : config.enableTestHooks
          ? [TestMaintenanceController]
          : [];
    return {
      module: MaintenanceModule,
      imports: [UsageSizesModule],
      controllers,
      providers: [MaintenanceService],
    };
  }
}
