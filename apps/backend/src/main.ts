import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { configureApp } from './bootstrap.js';
import { ConfigError, loadConfig, type AppConfig } from './config/config.js';
import {
  checkSecretsFor,
  checkStorageSecrets,
  loadSecrets,
  type AppSecrets,
} from './config/secrets.js';

function startupOrExit(): { config: AppConfig; secrets: AppSecrets } {
  try {
    const config = loadConfig(process.env);
    // Read once, from the mounted file only (ADR-0012 round 3); never from the environment.
    const secrets = loadSecrets(config.secretsFile);
    checkSecretsFor(config, secrets);
    checkStorageSecrets(config, secrets);
    return { config, secrets };
  } catch (e) {
    if (e instanceof ConfigError) {
      // Names the setting only; no values, so no secrets are printed (TC-143).
      console.error(e.message);
      process.exit(1);
    }
    throw e;
  }
}

async function bootstrap(): Promise<void> {
  const { config, secrets } = startupOrExit();
  const app = await NestFactory.create<NestExpressApplication>(
    AppModule.forRoot(config, { secrets }),
    { bodyParser: false, bufferLogs: true },
  );
  configureApp(app);
  app.enableShutdownHooks();
  await app.listen(config.port);
}

void bootstrap();
