import { Global, Module, type DynamicModule, type ModuleMetadata } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { AuditModule } from './audit/audit.service.js';
import { AuthModule } from './auth/auth.module.js';
import { DbSessionResolver } from './auth/sessions.js';
import { ClockModule } from './clock/clock.module.js';
import { RolesGuard } from './common/auth/roles.guard.js';
import { SessionResolver } from './common/auth/session.js';
import { ErrorFilter } from './common/errors/error.filter.js';
import { JsonLogger, type LogSink } from './common/logging/json-logger.js';
import type { AppConfig } from './config/config.js';
import { ConfigModule } from './config/config.module.js';
import { NO_SECRETS, type AppSecrets } from './config/secrets.js';
import { CatalogueModule } from './catalogue/catalogue.module.js';
import { DatabaseModule } from './database/database.module.js';
import { ParsingModule } from './parsing/parsing.module.js';
import { QueueModule } from './queue/queue.module.js';
import { UploadsModule } from './uploads/uploads.module.js';
import { ParseItemsModule } from './parse-items/parse-items.module.js';
import { MaintenanceModule } from './maintenance/maintenance.module.js';
import { StorageModule } from './storage/storage.module.js';
import { TalentsModule } from './talents/talents.module.js';
import { EmailModule } from './email/email.module.js';
import { HealthModule } from './health/health.module.js';
import { TestHooksModule } from './test-hooks/test-hooks.module.js';
import { UsageModule } from './usage/usage.module.js';
import { UsersModule } from './users/users.module.js';

export const APP_SECRETS = Symbol('APP_SECRETS');

export interface AppModuleOptions {
  /** From the mounted secret file (loadSecrets). Default: none, so every /api call is refused. */
  secrets?: AppSecrets;
  /** Where log lines go (tests capture them). Default: stdout. */
  logSink?: LogSink;
}

/** Process-wide singletons: logger, secrets, the session resolver (cookie -> session row, ADR-0015). */
@Global()
@Module({})
class CoreModule {
  static forRoot(config: AppConfig, options: AppModuleOptions): DynamicModule {
    return {
      module: CoreModule,
      providers: [
        { provide: JsonLogger, useValue: new JsonLogger(config.logLevel, options.logSink) },
        { provide: APP_SECRETS, useValue: options.secrets ?? NO_SECRETS },
        { provide: SessionResolver, useClass: DbSessionResolver },
      ],
      exports: [JsonLogger, APP_SECRETS, SessionResolver],
    };
  }
}

/** Feature modules per ROLE (ADR-0002): the API serves /api/v1 behind the Worker; the worker serves /internal/*. */
function featureModules(
  config: AppConfig,
  secrets: AppSecrets,
): NonNullable<ModuleMetadata['imports']> {
  if (config.role === 'api') {
    const users = UsersModule.forRoot(config);
    const parsing = ParsingModule.forRoot(config);
    return [
      AuditModule,
      EmailModule.forRoot(config, secrets),
      HealthModule,
      users,
      AuthModule.forRoot(users),
      CatalogueModule,
      TalentsModule,
      UsageModule,
      parsing,
      UploadsModule.forRoot(config),
      ParseItemsModule.forRoot(parsing),
      MaintenanceModule.forRoot(config),
    ];
  }
  // worker: runParseJob (T-035) and runMaintenance (T-041)
  return [ParsingModule.forRoot(config), MaintenanceModule.forRoot(config)];
}

/** Root module. Feature modules (auth, users, talents, ...) are added by later tasks. */
@Module({})
export class AppModule {
  static forRoot(config: AppConfig, options: AppModuleOptions = {}): DynamicModule {
    return {
      module: AppModule,
      imports: [
        ConfigModule.forRoot(config),
        CoreModule.forRoot(config, options),
        ClockModule.forRoot(config),
        DatabaseModule.forRoot(config, options.secrets ?? NO_SECRETS),
        StorageModule.forRoot(config, options.secrets ?? NO_SECRETS),
        QueueModule.forRoot(config),
        TestHooksModule.forRoot(config),
        ...featureModules(config, options.secrets ?? NO_SECRETS),
      ],
      providers: [
        { provide: APP_FILTER, useClass: ErrorFilter },
        { provide: APP_GUARD, useClass: RolesGuard },
      ],
    };
  }
}
