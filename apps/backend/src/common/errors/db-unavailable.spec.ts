// T-005 / TC-136 (503 mapping part): a database outage is 503 SERVICE_UNAVAILABLE with
// details.retryable, details.reason and Retry-After: 60, never a 500.
import { Controller } from '@nestjs/common';
import request from 'supertest';
import { createValidator } from '@tahub/contracts/validator';
import { boot, viaWorker, type Booted } from '../../testing/boot.js';
import { Operation } from '../auth/operation.decorator.js';
import { classifyDbError, serviceUnavailable } from './db-errors.js';

const errorSchema = createValidator().schema('Error');
const pgError = (code: string, message = 'db said no') =>
  Object.assign(new Error(message), { code });

let thrown: unknown;

@Controller()
class DbBackedStub {
  @Operation('getHealth') // PUBLIC, so the guard lets it through; stands in for any DB-backed operation
  get(): never {
    throw thrown;
  }
}

describe('classifyDbError', () => {
  it.each([
    ['SQLSTATE 53000 (Neon quota, compute suspended)', pgError('53000'), 'DATABASE_QUOTA'],
    ['SQLSTATE 53100 (storage cap hit on write)', pgError('53100'), 'DATABASE_QUOTA'],
    [
      'Prisma error wrapping 53000 in meta',
      { code: 'P2010', meta: { code: '53000' } },
      'DATABASE_QUOTA',
    ],
    [
      'Prisma driver-adapter error with the SQLSTATE in cause',
      { name: 'DriverAdapterError', cause: { kind: 'postgres', originalCode: '53000' } },
      'DATABASE_QUOTA',
    ],
    ['ECONNREFUSED', pgError('ECONNREFUSED'), 'DATABASE_UNAVAILABLE'],
    [
      'ETIMEDOUT inside an AggregateError',
      new AggregateError([pgError('ETIMEDOUT')]),
      'DATABASE_UNAVAILABLE',
    ],
    ['SQLSTATE 57P01 admin shutdown', pgError('57P01'), 'DATABASE_UNAVAILABLE'],
    ['SQLSTATE 08006 connection failure', pgError('08006'), 'DATABASE_UNAVAILABLE'],
    ['Prisma P1001 cannot reach server', { code: 'P1001' }, 'DATABASE_UNAVAILABLE'],
    [
      'node-postgres dropped connection',
      new Error('Connection terminated unexpectedly'),
      'DATABASE_UNAVAILABLE',
    ],
  ])('%s -> %s', (_label, err, expected) => {
    expect(classifyDbError(err)).toBe(expected);
  });

  it.each([
    ['unique violation 23505', pgError('23505')],
    ['plain error', new Error('nope')],
    ['not an object', 'text'],
    ['null', null],
  ])('%s is not an outage', (_label, err) => {
    expect(classifyDbError(err)).toBeNull();
  });
});

describe('database outage -> 503 (TC-136 mapping)', () => {
  let b: Booted;
  beforeAll(async () => {
    b = await boot({ controllers: [DbBackedStub] });
  });
  afterAll(async () => b.close());

  it.each([
    ['53000', 'DATABASE_QUOTA'],
    ['53100', 'DATABASE_QUOTA'],
    ['ECONNREFUSED', 'DATABASE_UNAVAILABLE'],
  ])('%s -> 503 SERVICE_UNAVAILABLE reason %s, Retry-After 60', async (code, reason) => {
    thrown = pgError(code, 'quota exceeded for talent nguyen.canary@example.com');
    const res = await request(b.server).get('/api/v1/health').set(viaWorker);
    expect(res.status).toBe(503);
    expect(res.headers['retry-after']).toBe('60');
    expect(res.body).toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
      details: { retryable: true, reason },
    });
    expect(errorSchema(res.body)).toBe(true);
    expect(JSON.stringify(res.body)).not.toContain('canary');
  });

  it('logs a db_quota_suspended line with the reason only', async () => {
    b.logs.length = 0;
    thrown = pgError('53000', 'quota for nguyen.canary@example.com');
    await request(b.server).get('/api/v1/health').set(viaWorker);
    const line = b.logs.map((l) => JSON.parse(l)).find((l) => l.msg === 'db_quota_suspended');
    expect(line).toMatchObject({ level: 'warn', reason: 'DATABASE_QUOTA' });
    expect(b.logs.join('\n')).not.toContain('canary');
  });

  // T-070: the two log-based metrics tahub-ops reads for its outage mail (ADR-0012). A busy
  // combine slot is a 503 too and must not look like a database outage.
  it('logs db_unavailable for an unreachable database, and neither metric for BUSY', async () => {
    const messages = async (e: unknown) => {
      b.logs.length = 0;
      thrown = e;
      await request(b.server).get('/api/v1/health').set(viaWorker);
      return b.logs.map((l) => (JSON.parse(l) as { msg: string }).msg);
    };
    expect(await messages(pgError('ECONNREFUSED'))).toContain('db_unavailable');
    const busy = await messages(serviceUnavailable('BUSY'));
    expect(busy).toContain('service_unavailable');
    expect(busy).not.toContain('db_unavailable');
    expect(busy).not.toContain('db_quota_suspended');
  });
});
