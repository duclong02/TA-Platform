// T-005 redaction (NFR-005, BE-043; TC-113 / TC-074 backend part): no email, phone, search text,
// token or file content reaches a log line; emails appear only masked (P-14: a***@example.test).
// All values are synthetic canaries.
import { Body, Controller, HttpCode, Inject } from '@nestjs/common';
import request from 'supertest';
import { boot, FRONTEND_ORIGIN, PROXY_KEY, type Booted } from '../../testing/boot.js';
import { Operation } from '../auth/operation.decorator.js';
import { JsonLogger } from './json-logger.js';
import { maskEmail, redactString, redactValue } from './redact.js';

const CANARY = {
  email: 'canary.zq81@example.test',
  phone: '0900 001 234',
  phoneE164: '+84900001234',
  search: 'Nguyễn CanaryZq81 Văn',
  token: 'tok_CanaryZq81aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  cvText: 'Kinh nghiệm CanaryZq81 sentence from a CV',
  fileBase64: 'Q2FuYXJ5WnE4MSBmaWxlIGNvbnRlbnQgQ2FuYXJ5WnE4MSBmaWxl',
};
const allCanaries = [
  CANARY.email,
  'canary.zq81',
  CANARY.phone,
  CANARY.phoneE164,
  '900001234',
  'CanaryZq81',
  CANARY.token,
  CANARY.fileBase64,
];

/** A careless handler that logs everything it gets: redaction must still hold. */
@Controller()
class CarelessController {
  constructor(@Inject(JsonLogger) private readonly logger: JsonLogger) {}

  @Operation('requestSignInLink')
  @HttpCode(202)
  signIn(@Body() body: Record<string, unknown>): { ok: true } {
    this.logger.info(`sign-in requested for ${String(body.email)}`, { email: body.email, body });
    this.logger.debug('raw body', body);
    this.logger.warn({ q: CANARY.search, phone: CANARY.phone, note: 'x' });
    this.logger.error('failed', new Error(`parse failed: ${CANARY.cvText} ${CANARY.phoneE164}`));
    return { ok: true };
  }
}

describe('redaction helpers', () => {
  it('masks emails as first letter + *** + domain', () => {
    expect(maskEmail('anna@example.test')).toBe('a***@example.test');
    expect(maskEmail(`write to ${CANARY.email} now`)).toBe('write to c***@example.test now');
  });

  it('replaces phones in common Vietnamese and E.164 forms', () => {
    for (const p of [
      '0900001234',
      '0900 001 234',
      '090.000.1234',
      '+84 900 001 234',
      '+84900001234',
      '(028) 3822 1234',
    ]) {
      expect([p, redactString(`call ${p}`)]).toEqual([p, 'call [PHONE]']);
    }
  });

  it('keeps short numbers, timestamps and UUIDs', () => {
    const s =
      'status 503 after 1234 ms at 2026-12-12T03:00:00Z id 6f1c1e7e-1b7a-4a39-9c51-0d2f1b5d2a11';
    expect(redactString(s)).toBe(s);
  });

  it('replaces bearer and long tokens', () => {
    expect(redactString(`Authorization: Bearer ${CANARY.token}`)).toBe(
      'Authorization: Bearer [REDACTED]',
    );
    expect(redactString(`t=${CANARY.token}`)).toBe('t=[TOKEN]');
  });

  it('drops fields with personal data, search text, secrets and file content by name', () => {
    const out = redactValue({
      q: CANARY.search,
      fullName: 'Nguyễn Văn CanaryZq81',
      contacts: [{ type: 'phone', value: CANARY.phoneE164 }],
      phoneNumber: '1',
      sessionToken: 'a',
      proxyAuthKeys: ['k'],
      databaseUrl: 'postgresql://u:p@h/db',
      fileContent: 'Q2Fu',
      buffer: Buffer.from(CANARY.cvText),
      email: CANARY.email,
      talentId: '6f1c1e7e-1b7a-4a39-9c51-0d2f1b5d2a11',
      status: 'PARSED',
    }) as Record<string, unknown>;
    const json = JSON.stringify(out);
    for (const c of allCanaries) expect(json).not.toContain(c);
    expect(json).not.toContain('postgresql://');
    expect(out).toMatchObject({
      q: '[REDACTED]',
      fullName: '[REDACTED]',
      email: 'c***@example.test',
      talentId: '6f1c1e7e-1b7a-4a39-9c51-0d2f1b5d2a11',
      status: 'PARSED',
      buffer: `[BINARY ${Buffer.byteLength(CANARY.cvText)} bytes]`,
    });
  });
});

describe('redaction end to end (TC-113 backend part)', () => {
  let b: Booted;
  beforeAll(async () => {
    b = await boot({ controllers: [CarelessController] });
  });
  afterAll(async () => b.close());

  it('no canary appears in any log line of a request, at debug level', async () => {
    b.logs.length = 0;
    const res = await request(b.server)
      .post(
        `/api/v1/auth/sign-in-links?q=${encodeURIComponent(CANARY.search)}&email=${CANARY.email}`,
      )
      .set('X-Proxy-Auth', PROXY_KEY)
      .set('Origin', FRONTEND_ORIGIN)
      .set('Authorization', `Bearer ${CANARY.token}`)
      .set('Cookie', `__Host-tahub_session=${CANARY.token}`)
      .send({
        email: CANARY.email,
        phone: CANARY.phone,
        q: CANARY.search,
        cv: { text: CANARY.cvText, fileContent: CANARY.fileBase64 },
      });
    expect(res.status).toBe(202);

    expect(b.logs.length).toBeGreaterThanOrEqual(5);
    const all = b.logs.join('\n');
    for (const c of [...allCanaries, encodeURIComponent(CANARY.search)]) {
      expect([c, all.includes(c)]).toEqual([c, false]);
    }
    // the email is there only masked
    expect(all).toContain('c***@example.test');
    // every line is JSON; the request's own lines (five from the handler + the request line) carry its id
    const lines = b.logs.map((l) => JSON.parse(l));
    const mine = lines.filter((l) => l.requestId === res.headers['x-request-id']);
    expect(mine.length).toBeGreaterThanOrEqual(5);
    expect(mine.some((l) => l.msg === 'request')).toBe(true);
  });

  it('the request line has method, route template, status and duration only', async () => {
    b.logs.length = 0;
    await request(b.server)
      .get(`/api/v1/health?q=${encodeURIComponent(CANARY.search)}`)
      .set('X-Proxy-Auth', PROXY_KEY);
    const line = b.logs.map((l) => JSON.parse(l)).find((l) => l.msg === 'request');
    expect(Object.keys(line).sort()).toEqual(
      ['durationMs', 'level', 'method', 'msg', 'requestId', 'route', 'status', 'time'].sort(),
    );
    expect(line).toMatchObject({ method: 'GET', route: '/api/v1/health', status: 200 });
    expect(JSON.stringify(line)).not.toContain('CanaryZq81');
  });

  it('an unmatched path is logged as (unmatched), not as the URL', async () => {
    b.logs.length = 0;
    await request(b.server)
      .get(`/api/v1/talents-by-name/${CANARY.search}`)
      .set('X-Proxy-Auth', PROXY_KEY);
    const line = b.logs.map((l) => JSON.parse(l)).find((l) => l.msg === 'request');
    expect(line.route).toBe('(unmatched)');
    expect(b.logs.join('\n')).not.toContain('CanaryZq81');
  });
});

describe('UUIDs and request ids survive redaction (FU-001)', () => {
  // Digit runs across the hyphens of these ids have 9+ digits, the shape the phone rule looks for.
  const ids = [
    'f6d39ab4-1234-5678-9abc-def012345678',
    '12345678-1234-4234-8234-123456789012',
    'F6D39AB4-1234-5678-9ABC-DEF012345678',
    '00000000-0000-4000-8000-000000000000',
  ];

  it('keeps each id intact in free text, alone and next to punctuation', () => {
    for (const id of ids) {
      for (const s of [id, `request ${id} failed`, `(${id})`, `id=${id},`, `"${id}"`]) {
        expect(redactString(s)).toBe(s);
      }
    }
  });

  it('keeps several ids in one string, and ids in fields and arrays', () => {
    const s = `${ids[0]} -> ${ids[1]} -> ${ids[2]}`;
    expect(redactString(s)).toBe(s);
    expect(redactValue({ requestId: ids[1], talentIds: [ids[0], ids[3]] })).toEqual({
      requestId: ids[1],
      talentIds: [ids[0], ids[3]],
    });
  });

  it('still removes phones next to an id', () => {
    expect(redactString(`${ids[1]} 0900 001 234`)).toBe(`${ids[1]} [PHONE]`);
    expect(redactString(`0900001234 ${ids[0]}`)).toBe(`[PHONE] ${ids[0]}`);
    expect(redactString(`${ids[0]}:+84900001234`)).toBe(`${ids[0]}:[PHONE]`);
  });

  it('a digit-only 36-character id that is not UUID-shaped is still treated as a phone', () => {
    expect(redactString('call 0900-001-234-0900-001-234')).toBe('call [PHONE]');
  });

  it('a string cannot forge the internal placeholder to smuggle text', () => {
    const out = redactString(`\uE0000\uE000 0900001234 ${ids[0]}`);
    expect(out).not.toContain('0900001234');
    expect(out).toContain(ids[0]);
  });

  it('a long token glued to an id is still replaced', () => {
    expect(redactString(`${ids[0]}/${CANARY.token}`)).toBe(`${ids[0]}/[TOKEN]`);
  });
});

describe('request ids in log lines (FU-001)', () => {
  let b: Booted;
  beforeAll(async () => {
    b = await boot({ controllers: [CarelessController] });
  });
  afterAll(async () => b.close());

  it('a digit-heavy X-Request-Id from the Worker appears intact in every line, also when logged as a field', async () => {
    const rid = '12345678-1234-4234-8234-123456789012';
    b.logs.length = 0;
    const logger = b.app.get(JsonLogger);
    const res = await request(b.server)
      .get('/api/v1/health')
      .set('X-Proxy-Auth', PROXY_KEY)
      .set('X-Request-Id', rid);
    expect(res.headers['x-request-id']).toBe(rid);
    logger.info(`retry of ${rid}`, { previousRequestId: rid });
    const lines = b.logs.map((l) => JSON.parse(l));
    expect(lines.find((l) => l.msg === 'request')?.requestId).toBe(rid);
    const last = lines[lines.length - 1];
    expect(last).toMatchObject({ msg: `retry of ${rid}`, previousRequestId: rid });
    expect(b.logs.join('\n')).not.toContain('[PHONE]');
  });
});
