// TC-130 (unit part), INT-013.1: getHealth is anonymous, minimal, makes no database call.
import request from 'supertest';
import { createValidator } from '@tahub/contracts/validator';
import { boot, PROXY_KEY, type Booted } from '../testing/boot.js';

const validator = createValidator();

describe('getHealth (TC-130, INT-013.1)', () => {
  let b: Booted;
  afterEach(async () => b?.close());

  it('answers exactly {status: "ok", version: <GIT_SHA>} without a session', async () => {
    b = await boot({ env: { GIT_SHA: 'abc1234' } });
    const res = await request(b.server).get('/api/v1/health').set('X-Proxy-Auth', PROXY_KEY);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', version: 'abc1234' });
    expect(Object.keys(res.body).sort()).toEqual(['status', 'version']);
    expect(validator.validateResponse('getHealth', 200, res.body)).toEqual({
      valid: true,
      errors: [],
    });
  });

  it('defaults version to "dev" when GIT_SHA is not set', async () => {
    b = await boot();
    const res = await request(b.server).get('/api/v1/health').set('X-Proxy-Auth', PROXY_KEY);
    expect(res.body).toEqual({ status: 'ok', version: 'dev' });
  });

  it('still answers 200 when the configured database is unreachable (no database call)', async () => {
    b = await boot({ secrets: { databaseUrl: 'postgresql://u:p@127.0.0.1:1/none' } });
    const res = await request(b.server).get('/api/v1/health').set('X-Proxy-Auth', PROXY_KEY);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
  });

  it('without the proxy secret is 403 FORBIDDEN in the contract Error shape (TC-121)', async () => {
    b = await boot();
    const res = await request(b.server).get('/api/v1/health');
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('FORBIDDEN');
    expect(validator.validateResponse('getHealth', 403, res.body).valid).toBe(true);
  });

  it('is not served by the worker role', async () => {
    b = await boot({ env: { ROLE: 'worker' } });
    const res = await request(b.server).get('/api/v1/health').set('X-Proxy-Auth', PROXY_KEY);
    expect(res.status).toBe(404);
  });
});
