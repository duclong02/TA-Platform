// x-roles guard (T-005; TC-106 groundwork): roles come from the contract table, never from code.
import { Controller, Get, HttpCode } from '@nestjs/common';
import request from 'supertest';
import { boot, viaWorker, type Booted } from '../../testing/boot.js';
import { OPERATIONS, type OperationId } from '../contract.generated.js';
import { Operation } from './operation.decorator.js';
import { SessionResolver, type SessionPrincipal } from './session.js';

@Controller()
class OpsStub {
  @Operation('getCurrentSession') // [ADMIN, RECRUITER]
  getCurrentSession(): { ok: true } {
    return { ok: true };
  }
  @Operation('getUsage') // [ADMIN]
  getUsage(): { ok: true } {
    return { ok: true };
  }
  @Operation('runMaintenance') // [INTERNAL]
  @HttpCode(200)
  runMaintenance(): { ok: true } {
    return { ok: true };
  }
  @Get('/api/v1/undocumented') // not a contract operation
  undocumented(): { ok: true } {
    return { ok: true };
  }
}

class FixedSession extends SessionResolver {
  constructor(private readonly p: SessionPrincipal | null) {
    super();
  }
  resolve(): Promise<SessionPrincipal | null> {
    return Promise.resolve(this.p);
  }
}

const as = (role: 'ADMIN' | 'RECRUITER' | null, env = {}) =>
  boot({
    env,
    controllers: [OpsStub],
    overrides: [
      {
        provide: SessionResolver,
        useValue: new FixedSession(role === null ? null : { userId: 'u-1', role }),
      },
    ],
  });

describe('x-roles guard', () => {
  let b: Booted;
  afterEach(async () => b?.close());

  it('anonymous: 401 UNAUTHENTICATED on session operations', async () => {
    b = await as(null);
    for (const p of ['/api/v1/auth/sessions/current', '/api/v1/admin/usage']) {
      const res = await request(b.server).get(p).set(viaWorker);
      expect([p, res.status, res.body.code]).toEqual([p, 401, 'UNAUTHENTICATED']);
    }
  });

  it('Recruiter: allowed on [ADMIN, RECRUITER], 403 FORBIDDEN on [ADMIN]', async () => {
    b = await as('RECRUITER');
    expect(
      (await request(b.server).get('/api/v1/auth/sessions/current').set(viaWorker)).status,
    ).toBe(200);
    const res = await request(b.server).get('/api/v1/admin/usage').set(viaWorker);
    expect([res.status, res.body.code]).toEqual([403, 'FORBIDDEN']);
  });

  it('Admin: allowed on both', async () => {
    b = await as('ADMIN');
    expect(
      (await request(b.server).get('/api/v1/auth/sessions/current').set(viaWorker)).status,
    ).toBe(200);
    expect((await request(b.server).get('/api/v1/admin/usage').set(viaWorker)).status).toBe(200);
  });

  it('the real resolver gives a request without a session cookie no session (and reads no database)', async () => {
    b = await boot({ controllers: [OpsStub] });
    expect(
      (await request(b.server).get('/api/v1/auth/sessions/current').set(viaWorker)).status,
    ).toBe(401);
  });

  it('an /api route that is not a contract operation is never served', async () => {
    b = await as('ADMIN');
    const res = await request(b.server).get('/api/v1/undocumented').set(viaWorker);
    expect([res.status, res.body.code]).toEqual([403, 'FORBIDDEN']);
  });

  it('INTERNAL operations are refused by the api role and served (behind IAM) by the worker role', async () => {
    b = await as('ADMIN');
    expect((await request(b.server).post('/internal/maintenance')).status).toBe(403);
    await b.close();
    b = await as(null, { ROLE: 'worker' });
    expect((await request(b.server).post('/internal/maintenance')).status).toBe(200);
  });
});

describe('contract role table', () => {
  const ids = Object.keys(OPERATIONS) as OperationId[];
  const roles = (id: OperationId) => OPERATIONS[id].roles as readonly string[];

  it('every operation has x-roles from the four allowed values', () => {
    for (const id of ids) {
      expect(roles(id).length).toBeGreaterThan(0);
      for (const r of roles(id)) expect(['PUBLIC', 'ADMIN', 'RECRUITER', 'INTERNAL']).toContain(r);
    }
  });

  it('PUBLIC is exactly requestSignInLink, confirmSignInLink and getHealth; INTERNAL is the two worker routes', () => {
    expect(ids.filter((id) => roles(id).includes('PUBLIC')).sort()).toEqual([
      'confirmSignInLink',
      'getHealth',
      'requestSignInLink',
    ]);
    expect(ids.filter((id) => roles(id).includes('INTERNAL')).sort()).toEqual([
      'runMaintenance',
      'runParseJob',
    ]);
  });
});
