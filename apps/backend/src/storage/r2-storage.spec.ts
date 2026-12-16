// T-033: the R2 adapter's request shapes against a recording fetch (R2 is not reachable here).
// The signature algorithm itself is proven against the AWS vectors in sigv4.spec.ts; the presigned
// URLs are checked here with the same verifier the local stand-in uses.
import { createHash } from 'node:crypto';
import { TestClock } from '../clock/clock.js';
import { StorageError, StorageRuleError, cvKey, incomingKey } from './object-storage.js';
import { R2Storage, type FetchFn } from './r2-storage.js';
import { verifyPresigned } from './sigv4.js';

const ACCOUNT = '0123456789abcdef0123456789abcdef';
const ENDPOINT = `https://${ACCOUNT}.r2.cloudflarestorage.com`;
// Fake credentials for the test only (not a real token).
const CREDS = {
  accessKeyId: 'TESTACCESSKEYID000000',
  secretAccessKey: 'test-secret-access-key-not-real-0000',
};
const UPLOAD = '3f1e2d3c-4b5a-4968-8778-695a4b3c2d1e';
const SHA = 'f'.repeat(64);

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: Buffer;
}

function setup(responses: Response[] = []) {
  const calls: Call[] = [];
  const fetchFn: FetchFn = async (url, init) => {
    calls.push({
      url,
      method: init.method ?? 'GET',
      headers: init.headers as Record<string, string>,
      body: init.body ? Buffer.from(init.body as Uint8Array) : undefined,
    });
    return responses.shift() ?? new Response(null, { status: 200 });
  };
  const clock = new TestClock(new Date('2026-12-16T09:00:00Z'));
  const r2 = new R2Storage({
    endpoint: ENDPOINT,
    bucket: 'tahub-stg-cv',
    credentials: CREDS,
    clock,
    fetch: fetchFn,
  });
  return { r2, calls, clock };
}

const verify = (method: string, url: string, headers: Record<string, string>, now: Date) =>
  verifyPresigned({
    region: 'auto',
    service: 's3',
    method,
    url: new URL(url),
    headers: { host: new URL(url).host, ...headers },
    credentialsFor: (id) => (id === CREDS.accessKeyId ? CREDS : undefined),
    now,
    maxExpiresS: 7 * 86400,
  });

describe('R2Storage (T-033)', () => {
  it('presigned PUT: path-style on the account endpoint, region auto, signed type and length, 10 min', () => {
    const { r2, clock } = setup();
    const t = r2.presignPut(incomingKey(UPLOAD, 0), {
      contentType: 'image/heic',
      contentLength: 2048,
      ttlS: 600,
    });
    const u = new URL(t.url);
    expect(u.origin).toBe(ENDPOINT);
    expect(u.pathname).toBe(`/tahub-stg-cv/incoming/${UPLOAD}/0`);
    expect(u.searchParams.get('X-Amz-Credential')).toBe(
      `${CREDS.accessKeyId}/20261216/auto/s3/aws4_request`,
    );
    expect(u.searchParams.get('X-Amz-SignedHeaders')).toBe('content-length;content-type;host');
    expect(u.searchParams.get('X-Amz-Expires')).toBe('600');
    expect(t.headers).toEqual({ 'Content-Type': 'image/heic', 'Content-Length': '2048' });
    expect(t.expiresAt.toISOString()).toBe('2026-12-16T09:10:00.000Z');
    const ok = { 'content-type': 'image/heic', 'content-length': '2048' };
    expect(verify('PUT', t.url, ok, clock.now())).toEqual({ ok: true });
    expect(verify('PUT', t.url, { ...ok, 'content-length': '4096' }, clock.now()).ok).toBe(false);
    expect(verify('PUT', t.url, ok, new Date(clock.nowMs() + 601_000)).ok).toBe(false);
    // The secret never appears in the URL.
    expect(t.url).not.toContain(CREDS.secretAccessKey);
  });

  it('presigned GET: inline disposition and type are signed query parameters', () => {
    const { r2, clock } = setup();
    const g = r2.presignGet(cvKey(SHA, 'pdf'), { ttlS: 300, contentType: 'application/pdf' });
    const u = new URL(g.url);
    expect(u.searchParams.get('response-content-disposition')).toBe('inline');
    expect(u.searchParams.get('response-content-type')).toBe('application/pdf');
    expect(verify('GET', g.url, {}, clock.now())).toEqual({ ok: true });
    const tampered = new URL(g.url);
    tampered.searchParams.set('response-content-disposition', 'attachment');
    expect(verify('GET', tampered.toString(), {}, clock.now()).ok).toBe(false);
  });

  it('refuses what the rules refuse before any call', () => {
    const { r2, calls } = setup();
    expect(() =>
      r2.presignPut(incomingKey(UPLOAD, 0), {
        contentType: 'application/pdf',
        contentLength: 10 * 1024 * 1024 + 1,
        ttlS: 600,
      }),
    ).toThrow(StorageRuleError);
    expect(() => r2.presignGet(cvKey(SHA, 'pdf'), { ttlS: 0 })).toThrow(StorageRuleError);
    expect(calls).toEqual([]);
  });

  it('server calls use header auth with the body hash: put, head (404 = null), range, copy, delete', async () => {
    const { r2, calls } = setup([
      new Response(null, { status: 200 }),
      new Response(null, { status: 404 }),
      new Response(null, {
        status: 200,
        headers: {
          'content-length': '9',
          'content-type': 'application/pdf',
          'last-modified': 'Wed, 16 Dec 2026 09:00:00 GMT',
        },
      }),
      new Response('%PDF-', { status: 206 }),
      new Response('<CopyObjectResult/>', { status: 200 }),
      new Response(null, { status: 204 }),
    ]);
    const body = Buffer.from('%PDF-1.4 x');
    await r2.put(cvKey(SHA, 'pdf'), body, 'application/pdf');
    expect(await r2.head(incomingKey(UPLOAD, 1))).toBeNull();
    expect(await r2.head(cvKey(SHA, 'pdf'))).toEqual({
      size: 9,
      contentType: 'application/pdf',
      lastModified: new Date('2026-12-16T09:00:00Z'),
    });
    expect(await r2.getRange(incomingKey(UPLOAD, 0), 0, 63)).toEqual(Buffer.from('%PDF-'));
    await r2.copy(incomingKey(UPLOAD, 0), cvKey(SHA, 'pdf'));
    await r2.delete(incomingKey(UPLOAD, 0));

    expect(calls.map((c) => `${c.method} ${new URL(c.url).pathname}`)).toEqual([
      `PUT /tahub-stg-cv/cv/${SHA}.pdf`,
      `HEAD /tahub-stg-cv/incoming/${UPLOAD}/1`,
      `HEAD /tahub-stg-cv/cv/${SHA}.pdf`,
      `GET /tahub-stg-cv/incoming/${UPLOAD}/0`,
      `PUT /tahub-stg-cv/cv/${SHA}.pdf`,
      `DELETE /tahub-stg-cv/incoming/${UPLOAD}/0`,
    ]);
    const [p, , , range, copy] = calls as [Call, Call, Call, Call, Call];
    expect(p.headers['x-amz-content-sha256']).toBe(createHash('sha256').update(body).digest('hex'));
    expect(p.headers['content-type']).toBe('application/pdf');
    expect(p.body).toEqual(body);
    expect(p.headers.authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=TESTACCESSKEYID000000\/20261216\/auto\/s3\/aws4_request, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/,
    );
    expect(range.headers.range).toBe('bytes=0-63');
    expect(copy.headers['x-amz-copy-source']).toBe(`/tahub-stg-cv/incoming/${UPLOAD}/0`);
    for (const c of calls) {
      expect(c.headers.host).toBeUndefined();
      expect(JSON.stringify(c.headers)).not.toContain(CREDS.secretAccessKey);
    }
  });

  it('list follows continuation tokens and decodes XML', async () => {
    const page = (keys: string[], next?: string) =>
      new Response(
        `<?xml version="1.0"?><ListBucketResult><IsTruncated>${next ? 'true' : 'false'}</IsTruncated>${keys
          .map(
            (k) =>
              `<Contents><Key>${k}</Key><LastModified>2026-12-15T08:00:00.000Z</LastModified><Size>12</Size></Contents>`,
          )
          .join(
            '',
          )}${next ? `<NextContinuationToken>${next}</NextContinuationToken>` : ''}</ListBucketResult>`,
        { status: 200 },
      );
    const { r2, calls } = setup([
      page([`incoming/${UPLOAD}/0`], 'tok&amp;1'),
      page([`incoming/${UPLOAD}/1`]),
    ]);
    const out = await r2.list('incoming/');
    expect(out).toEqual([
      { key: `incoming/${UPLOAD}/0`, size: 12, lastModified: new Date('2026-12-15T08:00:00Z') },
      { key: `incoming/${UPLOAD}/1`, size: 12, lastModified: new Date('2026-12-15T08:00:00Z') },
    ]);
    const second = new URL(calls[1]?.url ?? '');
    expect(second.searchParams.get('list-type')).toBe('2');
    expect(second.searchParams.get('prefix')).toBe('incoming/');
    expect(second.searchParams.get('continuation-token')).toBe('tok&1');
  });

  it('a failed call is a StorageError with status and S3 code, never the credentials', async () => {
    const { r2 } = setup([
      new Response('<Error><Code>AccessDenied</Code></Error>', { status: 403 }),
    ]);
    const e = await r2.get(cvKey(SHA, 'pdf')).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(StorageError);
    expect(e).toMatchObject({ status: 403, code: 'AccessDenied' });
    expect(String(e)).not.toContain(CREDS.secretAccessKey);
  });
});
