import {
  Inject,
  Injectable,
  Module,
  type DynamicModule,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { SignInLinkService } from '../auth/sign-in-links.js';
import { JsonLogger } from '../common/logging/json-logger.js';
import { AppError } from '../common/errors/app-error.js';
import { classifyDbError } from '../common/errors/db-errors.js';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/config.js';
import { CloudRunJobRefresh, NoOpsRefresh, OpsRefreshTrigger } from './ops-refresh.js';
import { UsersController } from './users.controller.js';
import { UsersService } from './users.service.js';

/**
 * First Admin from ADMIN_BOOTSTRAP_EMAIL (ADR-0015, TC-005). Runs once per start and only when the
 * variable is set, so a start without it opens no database connection (TC-130); a database that
 * is down does not stop the start (the next start tries again).
 */
@Injectable()
export class AdminBootstrap implements OnApplicationBootstrap {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(UsersService) private readonly users: UsersService,
    @Inject(JsonLogger) private readonly logger: JsonLogger,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const email = this.config.adminBootstrapEmail;
    if (email === undefined) {
      this.logger.warn('admin_bootstrap_skipped', {
        reason: 'ADMIN_BOOTSTRAP_EMAIL not set; no Admin is created at start',
      });
      return;
    }
    try {
      const result = await this.users.bootstrapAdmin(email, this.config.adminBootstrapName);
      this.logger.info('admin_bootstrap', { result });
    } catch (e) {
      const outage =
        e instanceof AppError && e.code === 'SERVICE_UNAVAILABLE'
          ? 'DATABASE_UNAVAILABLE'
          : classifyDbError(e);
      if (outage === null) throw e;
      this.logger.error('admin_bootstrap_failed', { reason: outage });
    }
  }
}

@Module({})
export class UsersModule {
  static forRoot(config: AppConfig): DynamicModule {
    return {
      module: UsersModule,
      controllers: [UsersController],
      providers: [
        UsersService,
        SignInLinkService,
        AdminBootstrap,
        {
          provide: OpsRefreshTrigger,
          inject: [JsonLogger],
          useFactory: (logger: JsonLogger): OpsRefreshTrigger =>
            config.opsRefreshJob === undefined
              ? new NoOpsRefresh()
              : new CloudRunJobRefresh(
                  { job: config.opsRefreshJob, runApiBaseUrl: config.runApiBaseUrl },
                  logger,
                ),
        },
      ],
      exports: [UsersService, SignInLinkService, OpsRefreshTrigger],
    };
  }
}
