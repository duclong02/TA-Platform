// Prisma client for the running app (T-006, ADR-0013). The URL comes from the mounted secret file
// (T-005), never from the environment. The client connects lazily on the first query, so routes
// that do not touch the database (getHealth, TC-130) never open a connection or wake Neon.
import {
  Global,
  Inject,
  Injectable,
  Module,
  type DynamicModule,
  type OnModuleDestroy,
} from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { serviceUnavailable } from '../common/errors/db-errors.js';
import type { AppConfig } from '../config/config.js';
import type { AppSecrets } from '../config/secrets.js';
import { PrismaClient } from '../generated/prisma/client.js';

export type Database = PrismaClient;
export const DATABASE = Symbol('DATABASE');

export function createDatabase(url: string, applicationName: string): Database {
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString: url, application_name: applicationName }),
  });
}

/**
 * Stand-in when no databaseUrl is configured: every use is a 503 DATABASE_UNAVAILABLE, the same
 * answer the client would give for an unreachable database.
 */
function unconfiguredDatabase(): Database {
  return new Proxy({} as Database, {
    get(_t, prop) {
      if (prop === '$disconnect') return () => Promise.resolve();
      // Not a promise, and no Nest lifecycle hooks: Nest inspects provider values at start-up.
      if (typeof prop === 'symbol' || prop === 'then' || prop === 'constructor') return undefined;
      if (/^(on|before)[A-Z]/.test(prop)) return undefined;
      throw serviceUnavailable('DATABASE_UNAVAILABLE');
    },
  });
}

@Injectable()
class DatabaseLifecycle implements OnModuleDestroy {
  constructor(@Inject(DATABASE) private readonly db: Database) {}
  async onModuleDestroy(): Promise<void> {
    await this.db.$disconnect();
  }
}

@Global()
@Module({})
export class DatabaseModule {
  static forRoot(config: Pick<AppConfig, 'role'>, secrets: AppSecrets): DynamicModule {
    return {
      module: DatabaseModule,
      providers: [
        {
          provide: DATABASE,
          useFactory: (): Database =>
            secrets.databaseUrl === undefined
              ? unconfiguredDatabase()
              : createDatabase(secrets.databaseUrl, `tahub-${config.role}`),
        },
        DatabaseLifecycle,
      ],
      exports: [DATABASE],
    };
  }
}
