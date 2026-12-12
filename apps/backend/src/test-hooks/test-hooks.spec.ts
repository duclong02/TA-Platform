import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../app.module.js';
import { Clock, TestClock } from '../clock/clock.js';
import { loadConfig } from '../config/config.js';

async function boot(env: Record<string, string>): Promise<INestApplication> {
  const config = loadConfig({ APP_ENV: 'ci', ...env });
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule.forRoot(config)],
  }).compile();
  const app = moduleRef.createNestApplication();
  await app.init();
  return app;
}

describe('POST /__test/clock (TC-143)', () => {
  it('exists and moves the shared Clock when ENABLE_TEST_HOOKS=true', async () => {
    const app = await boot({ ENABLE_TEST_HOOKS: 'true' });
    const clock = app.get(Clock);
    expect(clock).toBeInstanceOf(TestClock);
    const server = app.getHttpServer();

    let res = await request(server).post('/__test/clock').send({ now: '2026-12-12T03:00:00Z' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ now: '2026-12-12T03:00:00.000Z' });
    expect(clock.now().toISOString()).toBe('2026-12-12T03:00:00.000Z');

    res = await request(server).post('/__test/clock').send({ advanceMs: 60_000 });
    expect(res.body).toEqual({ now: '2026-12-12T03:01:00.000Z' });

    res = await request(server).post('/__test/clock').send({ reset: true });
    expect(res.status).toBe(200);
    expect(Math.abs(new Date(res.body.now).getTime() - Date.now())).toBeLessThan(5_000);
    await app.close();
  });

  it('rejects bad bodies with 400', async () => {
    const app = await boot({ ENABLE_TEST_HOOKS: 'true' });
    const server = app.getHttpServer();
    expect((await request(server).post('/__test/clock').send({})).status).toBe(400);
    expect((await request(server).post('/__test/clock').send({ now: 'nope' })).status).toBe(400);
    expect((await request(server).post('/__test/clock').send({ advanceMs: 'x' })).status).toBe(400);
    expect(
      (
        await request(server)
          .post('/__test/clock')
          .send({ now: '2026-12-12T00:00:00Z', reset: true })
      ).status,
    ).toBe(400);
    await app.close();
  });

  it('is absent (404) and the Clock is the system clock when hooks are off', async () => {
    const app = await boot({});
    expect(app.get(Clock)).not.toBeInstanceOf(TestClock);
    const res = await request(app.getHttpServer())
      .post('/__test/clock')
      .send({ now: '2026-12-12T03:00:00Z' });
    expect(res.status).toBe(404);
    await app.close();
  });
});
