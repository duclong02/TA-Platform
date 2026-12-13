// TC-121 (local part), ADR-0008: without the right X-Proxy-Auth every /api path is 403 before routing.
import { Controller, HttpCode } from '@nestjs/common';
import request from 'supertest';
import { createValidator } from '@tahub/contracts/validator';
import {
  boot,
  FRONTEND_ORIGIN,
  NEXT_PROXY_KEY,
  PROXY_KEY,
  type Booted,
} from '../../testing/boot.js';
import { Operation, routePath } from '../auth/operation.decorator.js';
import { OPERATIONS, type OperationId } from '../contract.generated.js';
import { proxyKeyMatches } from './proxy-guard.js';

const errorSchema = createValidator().schema('Error');
const UUID = '6f1c1e7e-1b7a-4a39-9c51-0d2f1b5d2a11';

const apiOps = (Object.keys(OPERATIONS) as OperationId[]).filter(
  (id) => !(OPERATIONS[id].roles as readonly string[]).includes('INTERNAL'),
);

let sideEffects = 0;

/** A PUBLIC POST whose handler counts calls, to prove a refused call has no side effect. */
@Controller()
class CountingController {
  @Operation('requestSignInLink')
  @HttpCode(202)
  request(): { ok: true } {
    sideEffects += 1;
    return { ok: true };
  }
}

function call(server: Booted['server'], id: OperationId) {
  const method = OPERATIONS[id].method.toLowerCase() as 'get' | 'post' | 'patch' | 'put' | 'delete';
  const path = routePath(id).replace(/:\w+/g, UUID);
  return request(server)[method](path).set('Origin', FRONTEND_ORIGIN);
}

describe('X-Proxy-Auth guard (TC-121, ADR-0008)', () => {
  let b: Booted;
  beforeAll(async () => {
    b = await boot({ controllers: [CountingController] });
  });
  afterAll(async () => b.close());

  it(`refuses every /api operation of the contract without the secret (${apiOps.length} operations)`, async () => {
    expect(apiOps).toContain('getHealth');
    for (const id of apiOps) {
      const res = await call(b.server, id);
      expect([id, res.status]).toEqual([id, 403]);
      expect(res.body.code).toBe('FORBIDDEN');
      expect(errorSchema(res.body)).toBe(true);
    }
  });

  it('refuses every /api operation with a wrong secret, of the right and of a wrong length', async () => {
    const sameLength = PROXY_KEY.replace(/.$/, PROXY_KEY.endsWith('x') ? 'y' : 'x');
    for (const wrong of [sameLength, 'short', `${PROXY_KEY}extra`, '']) {
      for (const id of apiOps) {
        const res = await call(b.server, id).set('X-Proxy-Auth', wrong);
        expect([id, res.status]).toEqual([id, 403]);
      }
    }
  });

  it('refuses unknown /api paths too (the guard runs before routing)', async () => {
    for (const p of ['/api', '/api/', '/api/v2/anything', '/api/v1/../v1/health', '/api/v1/nope']) {
      const res = await request(b.server).get(p);
      expect([p, res.status]).toEqual([p, 403]);
    }
  });

  it('a refused sign-in request has no side effect', async () => {
    sideEffects = 0;
    const res = await request(b.server)
      .post('/api/v1/auth/sign-in-links')
      .set('Origin', FRONTEND_ORIGIN)
      .send({ email: 'someone@example.test' });
    expect(res.status).toBe(403);
    expect(sideEffects).toBe(0);
    const ok = await request(b.server)
      .post('/api/v1/auth/sign-in-links')
      .set('Origin', FRONTEND_ORIGIN)
      .set('X-Proxy-Auth', PROXY_KEY)
      .send({ email: 'someone@example.test' });
    expect(ok.status).toBe(202);
    expect(sideEffects).toBe(1);
  });

  it('lets the right secret through', async () => {
    const res = await request(b.server).get('/api/v1/health').set('X-Proxy-Auth', PROXY_KEY);
    expect(res.status).toBe(200);
  });

  it('does not guard non-/api paths (test hooks, worker /internal)', async () => {
    const res = await request(b.server).get('/apifoo');
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('NOT_FOUND');
  });

  it('never logs the presented secret', async () => {
    await request(b.server).get('/api/v1/health').set('X-Proxy-Auth', 'leaky-wrong-value-123');
    expect(b.logs.join('\n')).not.toContain('leaky-wrong-value-123');
    expect(b.logs.some((l) => l.includes('proxy auth refused'))).toBe(true);
  });
});

describe('dual-key rotation window (ADR-0008)', () => {
  it('accepts current and next during the window, then only the new key', async () => {
    const during = await boot({ secrets: { proxyAuthKeys: [PROXY_KEY, NEXT_PROXY_KEY] } });
    for (const k of [PROXY_KEY, NEXT_PROXY_KEY]) {
      expect(
        (await request(during.server).get('/api/v1/health').set('X-Proxy-Auth', k)).status,
      ).toBe(200);
    }
    await during.close();

    const after = await boot({ secrets: { proxyAuthKeys: [NEXT_PROXY_KEY] } });
    expect(
      (await request(after.server).get('/api/v1/health').set('X-Proxy-Auth', NEXT_PROXY_KEY))
        .status,
    ).toBe(200);
    expect(
      (await request(after.server).get('/api/v1/health').set('X-Proxy-Auth', PROXY_KEY)).status,
    ).toBe(403);
    await after.close();
  });

  it('with no key configured every /api call is refused, even with a header', async () => {
    const none = await boot({ secrets: { proxyAuthKeys: [] } });
    expect((await request(none.server).get('/api/v1/health').set('X-Proxy-Auth', '')).status).toBe(
      403,
    );
    expect(
      (await request(none.server).get('/api/v1/health').set('X-Proxy-Auth', PROXY_KEY)).status,
    ).toBe(403);
    await none.close();
  });
});

describe('proxyKeyMatches', () => {
  it('matches only an exact key', () => {
    expect(proxyKeyMatches(PROXY_KEY, [PROXY_KEY])).toBe(true);
    expect(proxyKeyMatches(NEXT_PROXY_KEY, [PROXY_KEY, NEXT_PROXY_KEY])).toBe(true);
    expect(proxyKeyMatches(PROXY_KEY.toUpperCase(), [PROXY_KEY])).toBe(false);
    expect(proxyKeyMatches(PROXY_KEY.slice(0, -1), [PROXY_KEY])).toBe(false);
    expect(proxyKeyMatches(undefined, [PROXY_KEY])).toBe(false);
    expect(proxyKeyMatches('', [''])).toBe(false);
    expect(proxyKeyMatches(PROXY_KEY, [])).toBe(false);
  });
});
