// Test helper: boots the real HTTP pipeline (configureApp) with captured logs. Not part of the build.
import 'reflect-metadata';
import type { Provider, Type } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { AppModule } from '../app.module.js';
import { configureApp } from '../bootstrap.js';
import { loadConfig, type Env } from '../config/config.js';
import type { AppSecrets } from '../config/secrets.js';

export const PROXY_KEY = 'test-proxy-key-0123456789abcdef0123456789';
export const NEXT_PROXY_KEY = 'test-proxy-key-next-fedcba9876543210fedcba';
export const FRONTEND_ORIGIN = 'http://localhost:8787';

export interface Booted {
  app: NestExpressApplication;
  server: ReturnType<NestExpressApplication['getHttpServer']>;
  logs: string[];
  close(): Promise<void>;
}

export interface BootOptions {
  env?: Env;
  secrets?: Partial<AppSecrets>;
  controllers?: Type<unknown>[];
  overrides?: { provide: unknown; useValue: unknown }[];
  providers?: Provider[];
}

export async function boot(opts: BootOptions = {}): Promise<Booted> {
  // PHOTO_TOOLS=vips runs the same suites on the image's tools (scripts/image-check.sh test).
  const tools = process.env.PHOTO_TOOLS;
  const config = loadConfig({
    APP_ENV: 'ci',
    LOG_LEVEL: 'debug',
    ...(tools ? { PHOTO_TOOLS: tools } : {}),
    ...opts.env,
  });
  const logs: string[] = [];
  const secrets: AppSecrets = {
    proxyAuthKeys: [PROXY_KEY],
    databaseUrl: undefined,
    ...opts.secrets,
  };
  let builder = Test.createTestingModule({
    imports: [AppModule.forRoot(config, { secrets, logSink: (l) => logs.push(l) })],
    controllers: opts.controllers ?? [],
    providers: opts.providers ?? [],
  });
  for (const o of opts.overrides ?? [])
    builder = builder.overrideProvider(o.provide).useValue(o.useValue);
  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({ bodyParser: false });
  configureApp(app);
  await app.init();
  return { app, server: app.getHttpServer(), logs, close: () => app.close() };
}

/** Headers the edge Worker adds to every forwarded call (ADR-0008). */
export const viaWorker = { 'X-Proxy-Auth': PROXY_KEY, Origin: FRONTEND_ORIGIN };

/** Fake Resend key for tests (low entropy on purpose: not a secret, and the secret scanner agrees). */
export const RESEND_TEST_KEY = 'test-resend-key-aaaaaaaaaaaaaaaa';
