// SigV4 against the published AWS examples (T-033: the R2 adapter's signing is unit-tested; it
// cannot reach R2 from here). Vectors:
// https://docs.aws.amazon.com/AmazonS3/latest/API/sigv4-query-string-auth.html ("An Example")
// https://docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-header-based-auth.html ("Example: GET Object")
import { presignUrl, signRequest, uriEncode, verifyPresigned, EMPTY_SHA256 } from './sigv4.js';

// AWS documentation example credentials (not a real key).
const AWS_EXAMPLE = {
  accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
  secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
};
const AT = new Date('2013-05-24T00:00:00Z');
const S3 = { region: 'us-east-1', service: 's3' };

describe('SigV4 (AWS published examples)', () => {
  it('presigned GET: the documented URL and signature aeeed9bb…', () => {
    const url = presignUrl({
      ...S3,
      method: 'GET',
      url: new URL('https://examplebucket.s3.amazonaws.com/test.txt'),
      credentials: AWS_EXAMPLE,
      now: AT,
      expiresInS: 86400,
    });
    expect(url).toBe(
      'https://examplebucket.s3.amazonaws.com/test.txt?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request&X-Amz-Date=20130524T000000Z&X-Amz-Expires=86400&X-Amz-SignedHeaders=host&X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404',
    );
  });

  it('header auth GET with Range: the documented signature f0e8bdb8…', () => {
    const h = signRequest({
      ...S3,
      method: 'GET',
      url: new URL('https://examplebucket.s3.amazonaws.com/test.txt'),
      credentials: AWS_EXAMPLE,
      now: AT,
      headers: { Range: 'bytes=0-9' },
      payloadHash: EMPTY_SHA256,
    });
    expect(h.authorization).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41',
    );
  });

  it('uriEncode keeps unreserved characters and encodes the rest as UTF-8 %XX', () => {
    expect(uriEncode('a-b_c.d~e')).toBe('a-b_c.d~e');
    expect(uriEncode('a b/c')).toBe('a%20b%2Fc');
    expect(uriEncode('a/b', false)).toBe('a/b');
    expect(uriEncode('Đ')).toBe('%C4%90');
  });
});

describe('verifyPresigned', () => {
  const creds = { accessKeyId: 'LOCALKEY', secretAccessKey: 'local-secret-for-tests-only' };
  const R = { region: 'auto', service: 's3' };
  const now = new Date('2026-12-16T10:00:00Z');
  const put = (): URL =>
    new URL(
      presignUrl({
        ...R,
        method: 'PUT',
        url: new URL('http://127.0.0.1:9000/tahub-local-cv/incoming/u1/0'),
        credentials: creds,
        now,
        expiresInS: 600,
        headers: { 'content-type': 'application/pdf', 'content-length': '1234' },
      }),
    );
  const verify = (url: URL, over: Partial<Parameters<typeof verifyPresigned>[0]> = {}) =>
    verifyPresigned({
      ...R,
      method: 'PUT',
      url,
      headers: { host: url.host, 'content-type': 'application/pdf', 'content-length': '1234' },
      credentialsFor: (id) => (id === creds.accessKeyId ? creds : undefined),
      now,
      maxExpiresS: 7 * 86400,
      ...over,
    });

  it('accepts the URL as signed, until its expiry (inclusive)', () => {
    expect(verify(put())).toEqual({ ok: true });
    expect(verify(put(), { now: new Date(now.getTime() + 600_000) })).toEqual({ ok: true });
  });

  it('refuses after expiry, another key, another method, other signed headers, no signature', () => {
    expect(verify(put(), { now: new Date(now.getTime() + 600_001) })).toEqual({
      ok: false,
      reason: 'expired',
    });
    const other = put();
    other.pathname = '/tahub-local-cv/incoming/u1/1';
    expect(verify(other)).toEqual({ ok: false, reason: 'signature_mismatch' });
    expect(verify(put(), { method: 'GET' })).toEqual({ ok: false, reason: 'signature_mismatch' });
    const u = put();
    expect(
      verify(u, {
        headers: { host: u.host, 'content-type': 'application/pdf', 'content-length': '1235' },
      }),
    ).toEqual({ ok: false, reason: 'signature_mismatch' });
    expect(
      verify(u, {
        headers: { host: u.host, 'content-type': 'text/html', 'content-length': '1234' },
      }),
    ).toEqual({ ok: false, reason: 'signature_mismatch' });
    expect(verify(u, { headers: { host: u.host, 'content-type': 'application/pdf' } })).toEqual({
      ok: false,
      reason: 'missing_signed_header',
    });
    const bare = new URL(u.toString());
    bare.search = '';
    expect(verify(bare)).toEqual({ ok: false, reason: 'missing_signature' });
  });

  it('refuses an unknown key, a tampered expiry and a URL dated in the future', () => {
    expect(verify(put(), { credentialsFor: () => undefined })).toEqual({
      ok: false,
      reason: 'unknown_key',
    });
    const longer = put();
    longer.searchParams.set('X-Amz-Expires', '6000');
    expect(verify(longer)).toEqual({ ok: false, reason: 'signature_mismatch' });
    const tooLong = put();
    tooLong.searchParams.set('X-Amz-Expires', String(8 * 86400));
    expect(verify(tooLong)).toEqual({ ok: false, reason: 'bad_expires' });
    expect(verify(put(), { now: new Date(now.getTime() - 120_000) })).toEqual({
      ok: false,
      reason: 'not_yet_valid',
    });
  });
});
