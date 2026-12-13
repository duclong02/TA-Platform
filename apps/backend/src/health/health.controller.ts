import { Controller, Inject } from '@nestjs/common';
import { Operation } from '../common/auth/operation.decorator.js';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/config.js';

/** INT-013.1 getHealth: `{status, version}` only, no session, no database call (TC-130). */
@Controller()
export class HealthController {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  @Operation('getHealth')
  getHealth(): { status: 'ok'; version: string } {
    return { status: 'ok', version: this.config.gitSha };
  }
}
