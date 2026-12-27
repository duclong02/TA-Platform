/** T-051: the usage indicator (INT-011.2). */
import { Module } from '@nestjs/common';
import { UsageSizesModule } from './usage-sizes.module.js';
import { UsageController } from './usage.controller.js';
import { UsageService } from './usage.service.js';

@Module({
  imports: [UsageSizesModule],
  controllers: [UsageController],
  providers: [UsageService],
})
export class UsageModule {}
