// CSRF check (ADR-0015): non-GET /api requests need the frontend Origin.
import { Controller, HttpCode } from '@nestjs/common';
import request from 'supertest';
import { boot, FRONTEND_ORIGIN, PROXY_KEY, type Booted } from '../../testing/boot.js';
import { Operation } from '../auth/operation.decorator.js';

@Controller()
class SignInStub {
  @Operation('requestSignInLink')
  @HttpCode(202)
  create(): { ok: true } {
    return { ok: true };
  }
}

describe('Origin check on state-changing requests (ADR-0015)', () => {
  let b: Booted;
  beforeAll(async () => {
    b = await boot({ controllers: [SignInStub] });
  });
  afterAll(async () => b.close());
  const post = () =>
    request(b.server).post('/api/v1/auth/sign-in-links').set('X-Proxy-Auth', PROXY_KEY);

  it('refuses a POST without Origin or with another origin', async () => {
    for (const origin of [
      undefined,
      'https://evil.example',
      `${FRONTEND_ORIGIN}.evil.example`,
      'null',
    ]) {
      const req = post();
      if (origin) req.set('Origin', origin);
      const res = await req.send({});
      expect([origin, res.status, res.body.code]).toEqual([origin, 403, 'FORBIDDEN']);
    }
  });

  it('accepts the frontend origin', async () => {
    expect((await post().set('Origin', FRONTEND_ORIGIN).send({})).status).toBe(202);
  });

  it('does not ask GET requests for an Origin', async () => {
    const res = await request(b.server).get('/api/v1/health').set('X-Proxy-Auth', PROXY_KEY);
    expect(res.status).toBe(200);
  });

  it('uses FRONTEND_ORIGIN from the configuration', async () => {
    const other = await boot({
      controllers: [SignInStub],
      env: { FRONTEND_ORIGIN: 'https://tahub-stg.example.workers.dev' },
    });
    const send = (o: string) =>
      request(other.server)
        .post('/api/v1/auth/sign-in-links')
        .set('X-Proxy-Auth', PROXY_KEY)
        .set('Origin', o)
        .send({});
    expect((await send('https://tahub-stg.example.workers.dev')).status).toBe(202);
    expect((await send(FRONTEND_ORIGIN)).status).toBe(403);
    await other.close();
  });
});
