import { Controller, Inject } from '@nestjs/common';
import { Operation } from '../common/auth/operation.decorator.js';
import { UsageService } from './usage.service.js';

@Controller()
export class UsageController {
  constructor(@Inject(UsageService) private readonly usage: UsageService) {}

  /** INT-011.2. [ADMIN]. */
  @Operation('getUsage')
  get() {
    return this.usage.get();
  }
}
