// HTTP pipeline shared by main.ts and the tests, so tests exercise the real order (T-005):
// request id -> request log -> proxy secret (/api/*) -> Origin (non-GET /api/*) -> [local storage
// stand-in, /__storage/*] -> JSON body -> router
// -> x-roles guard -> handler -> error filter.
import type { NestExpressApplication } from '@nestjs/platform-express';
import { APP_SECRETS } from './app.module.js';
import { proxyGuardMiddleware } from './common/http/proxy-guard.js';
import { internalPathsRefused } from './common/http/internal-paths.js';
import { originCheckMiddleware } from './common/http/origin-check.js';
import { requestIdMiddleware } from './common/http/request-context.js';
import { JsonLogger } from './common/logging/json-logger.js';
import { requestLogMiddleware } from './common/logging/request-log.js';
import { APP_CONFIG } from './config/config.module.js';
import type { AppConfig } from './config/config.js';
import type { AppSecrets } from './config/secrets.js';
import { LocalStorage, LOCAL_STORAGE_PATH } from './storage/local-storage.js';
import { ObjectStorage } from './storage/object-storage.js';

/** Request bodies are JSON only (contract conventions) and small; uploads go straight to R2. */
export const JSON_BODY_LIMIT = '256kb';

/** Create the app with `{ bodyParser: false }`, then call this before `init()`/`listen()`. */
export function configureApp(app: NestExpressApplication): NestExpressApplication {
  const config = app.get<AppConfig>(APP_CONFIG);
  const secrets = app.get<AppSecrets>(APP_SECRETS);
  const logger = app.get(JsonLogger);

  app.useLogger(logger);
  app.disable('x-powered-by');
  app.set('trust proxy', false); // the client IP comes only from X-Client-IP behind the proxy secret
  app.use(requestIdMiddleware);
  app.use(requestLogMiddleware(logger));
  app.use(proxyGuardMiddleware(secrets.proxyAuthKeys, logger));
  if (config.role === 'api') app.use(internalPathsRefused); // TC-131: /internal/* is worker-only
  app.use(originCheckMiddleware(config.frontendOrigin, logger));
  // T-033: the local storage stand-in's presigned PUT/GET (local/ci only; never under /api).
  // Mounted before the body parser so the upload streams to disk.
  const storage = app.get(ObjectStorage);
  if (storage instanceof LocalStorage && config.role === 'api') {
    app.use(LOCAL_STORAGE_PATH, storage.handler());
  }
  app.useBodyParser('json', { limit: JSON_BODY_LIMIT });
  return app;
}
