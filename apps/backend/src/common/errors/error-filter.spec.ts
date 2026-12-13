// T-005 global error filter: every error is the contract `Error` (TC-096) with VI/EN text and the request id.
import { Body, Controller, HttpCode } from '@nestjs/common';
import request from 'supertest';
import { createValidator } from '@tahub/contracts/validator';
import { boot, viaWorker, type Booted } from '../../testing/boot.js';
import { Operation } from '../auth/operation.decorator.js';
import { ERROR_CODES, type ErrorCode } from '../contract.generated.js';
import { ERROR_MESSAGES } from '../i18n/messages.js';
import { AppError, DEFAULT_STATUS } from './app-error.js';
import { errorBody } from './error-body.js';
import { toAppError } from './error.filter.js';

const errorSchema = createValidator().schema('Error');

/** Minimal valid details for the codes whose details the contract requires. */
const DETAILS: Partial<Record<ErrorCode, Record<string, unknown>>> = {
  VALIDATION_FAILED: { fields: [{ path: 'talent.fullName', rule: 'required' }] },
  VERSION_CONFLICT: { current: { version: 2, updatedAt: '2026-12-12T03:00:00Z' } },
  DUPLICATE_DECISION_REQUIRED: {
    matches: [
      {
        talentId: '0b7f2b8e-3e8a-4f63-a1f2-6d6c8c1c2b33',
        fullName: 'Nguyễn Văn A',
        matchedOn: [{ type: 'phone', value: '+84900000001' }],
      },
    ],
  },
  SERVICE_UNAVAILABLE: { retryable: true, reason: 'DATABASE_UNAVAILABLE' },
  IMAGE_TOO_LARGE: { photoIndex: 0, megapixels: 48 },
};

let thrown: unknown;

@Controller()
class ThrowingController {
  // getHealth is PUBLIC, so the guard lets the call through; the path is the contract's.
  @Operation('getHealth')
  get(): never {
    throw thrown;
  }

  // confirmSignInLink is a PUBLIC POST: used for body-parser errors.
  @Operation('confirmSignInLink')
  @HttpCode(200)
  post(@Body() body: unknown): unknown {
    return body;
  }
}

describe('error filter (T-005, TC-096)', () => {
  let b: Booted;
  beforeAll(async () => {
    b = await boot({ controllers: [ThrowingController] });
  });
  afterAll(async () => b.close());

  it.each(ERROR_CODES.map((c) => [c]))('%s leaves as a valid contract Error', async (code) => {
    thrown = new AppError(code, DETAILS[code]);
    const res = await request(b.server)
      .get('/api/v1/health')
      .set(viaWorker)
      .set('X-Request-Id', 'req-123');
    expect(res.status).toBe(DEFAULT_STATUS[code]);
    expect(res.body).toMatchObject({
      code,
      message_vi: ERROR_MESSAGES[code].vi,
      message_en: ERROR_MESSAGES[code].en,
      requestId: 'req-123',
    });
    expect(errorSchema(res.body)).toBe(true);
    if (res.status === 503) expect(res.headers['retry-after']).toBe('60');
    else expect(res.headers['retry-after']).toBeUndefined();
  });

  it('an unknown error is 500 INTERNAL_ERROR and its message is not sent to the client', async () => {
    thrown = new Error('boom with talent nguyen.canary@example.com');
    const res = await request(b.server).get('/api/v1/health').set(viaWorker);
    expect(res.status).toBe(500);
    expect(res.body.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(res.body)).not.toContain('canary');
    expect(errorSchema(res.body)).toBe(true);
    const logged = b.logs.find((l) => l.includes('unhandled error'));
    expect(logged).toBeDefined();
    expect(logged).not.toContain('nguyen.canary@');
  });

  it('a request id is made when none (or a bad one) is sent, and echoed in header and body', async () => {
    thrown = new AppError('NOT_FOUND');
    const res = await request(b.server)
      .get('/api/v1/health')
      .set(viaWorker)
      .set('X-Request-Id', 'bad id with spaces');
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(res.body.requestId).toBe(res.headers['x-request-id']);
  });

  it('an unknown /api route (with the proxy secret) is 404 NOT_FOUND', async () => {
    const res = await request(b.server).get('/api/v1/nothing-here').set(viaWorker);
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('NOT_FOUND');
    expect(errorSchema(res.body)).toBe(true);
  });

  it('malformed JSON is 400 VALIDATION_FAILED', async () => {
    const res = await request(b.server)
      .post('/api/v1/auth/sessions')
      .set(viaWorker)
      .set('Content-Type', 'application/json')
      .send('{"token": ');
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(errorSchema(res.body)).toBe(true);
  });

  it('a body over the JSON limit is refused, in the Error shape', async () => {
    const res = await request(b.server)
      .post('/api/v1/auth/sessions')
      .set(viaWorker)
      .send({ token: 'x'.repeat(300 * 1024) });
    expect(res.status).toBe(413);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(errorSchema(res.body)).toBe(true);
  });

  it('errorBody leaves out details and requestId when there are none', () => {
    expect(errorBody('FORBIDDEN', undefined)).toEqual({
      code: 'FORBIDDEN',
      message_vi: ERROR_MESSAGES.FORBIDDEN.vi,
      message_en: ERROR_MESSAGES.FORBIDDEN.en,
    });
  });

  it('toAppError keeps AppErrors as they are', () => {
    const e = new AppError('LAST_ADMIN');
    expect(toAppError(e)).toBe(e);
    expect(toAppError('a string').code).toBe('INTERNAL_ERROR');
  });
});
