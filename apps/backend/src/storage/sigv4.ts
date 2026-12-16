// AWS Signature Version 4 for the S3 API (T-033). R2 speaks the S3 API with region `auto`
// (https://developers.cloudflare.com/r2/api/s3/api/) and presigned URLs
// (https://developers.cloudflare.com/r2/api/s3/presigned-urls/). Written here instead of pulling
// the AWS SDK: the backend needs only presign (query auth) and header auth for a handful of object
// calls. Algorithm and the test vector in sigv4.spec.ts:
// https://docs.aws.amazon.com/AmazonS3/latest/API/sigv4-query-string-auth.html
// The same code verifies presigned URLs in the local storage stand-in (local-storage.ts).
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export const ALGORITHM = 'AWS4-HMAC-SHA256';
export const UNSIGNED_PAYLOAD = 'UNSIGNED-PAYLOAD';
export const EMPTY_SHA256 = createHash('sha256').update('').digest('hex');

export interface Credentials {
  accessKeyId: string;
  secretAccessKey: string;
}

export function sha256Hex(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

function hmac(key: string | Buffer, data: string): Buffer {
  return createHmac('sha256', key).update(data, 'utf8').digest();
}

/** RFC 3986 encoding as SigV4 wants it: unreserved characters stay, everything else is %XX. */
export function uriEncode(s: string, encodeSlash = true): string {
  let out = '';
  for (const ch of s) {
    if (/[A-Za-z0-9\-._~]/.test(ch) || (ch === '/' && !encodeSlash)) out += ch;
    else
      for (const b of Buffer.from(ch, 'utf8'))
        out += `%${b.toString(16).toUpperCase().padStart(2, '0')}`;
  }
  return out;
}

/** `20130524T000000Z` */
export function amzDate(at: Date): string {
  return at
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');
}

/** Parses `20130524T000000Z`; undefined when malformed. */
export function parseAmzDate(s: string): Date | undefined {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(s);
  if (!m) return undefined;
  const d = new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z`);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

export function signingKey(secret: string, date: string, region: string, service: string): Buffer {
  return hmac(hmac(hmac(hmac(`AWS4${secret}`, date), region), service), 'aws4_request');
}

function canonicalQuery(params: readonly (readonly [string, string])[]): string {
  return params
    .map(([k, v]) => [uriEncode(k), uriEncode(v)] as const)
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');
}

function canonicalHeaders(headers: Readonly<Record<string, string>>): {
  text: string;
  signed: string;
} {
  const entries = Object.entries(headers)
    .map(([k, v]) => [k.toLowerCase(), v.trim().replace(/\s+/g, ' ')] as const)
    .sort((a, b) => (a[0] < b[0] ? -1 : 1));
  return {
    text: entries.map(([k, v]) => `${k}:${v}\n`).join(''),
    signed: entries.map(([k]) => k).join(';'),
  };
}

/** The canonical URI of an S3 path: each segment encoded once, slashes kept. */
function canonicalUri(pathname: string): string {
  // `pathname` from URL is already percent-encoded; decode first so it is encoded exactly once.
  return uriEncode(decodeURIComponent(pathname), false);
}

export interface CanonicalInput {
  method: string;
  url: URL;
  /** Query parameters to sign (presign: includes the X-Amz-* ones, without X-Amz-Signature). */
  query: readonly (readonly [string, string])[];
  /** Headers to sign, including `host`. */
  headers: Readonly<Record<string, string>>;
  payloadHash: string;
}

export function canonicalRequest(c: CanonicalInput): { text: string; signedHeaders: string } {
  const h = canonicalHeaders(c.headers);
  const text = [
    c.method.toUpperCase(),
    canonicalUri(c.url.pathname),
    canonicalQuery(c.query),
    h.text,
    h.signed,
    c.payloadHash,
  ].join('\n');
  return { text, signedHeaders: h.signed };
}

export function stringToSign(at: Date, scope: string, canonical: string): string {
  return [ALGORITHM, amzDate(at), scope, sha256Hex(canonical)].join('\n');
}

export interface Region {
  region: string;
  service: string;
}

function scopeOf(at: Date, r: Region): string {
  return `${amzDate(at).slice(0, 8)}/${r.region}/${r.service}/aws4_request`;
}

export interface PresignInput extends Region {
  method: string;
  url: URL;
  credentials: Credentials;
  now: Date;
  expiresInS: number;
  /** Extra headers the client must send exactly (e.g. content-type, content-length). Host is added. */
  headers?: Readonly<Record<string, string>>;
  /** Extra query parameters to sign (e.g. response-content-disposition). */
  query?: Readonly<Record<string, string>>;
}

/** A presigned URL (query authentication, payload unsigned). */
export function presignUrl(p: PresignInput): string {
  const scope = scopeOf(p.now, p);
  const headers = { host: p.url.host, ...lower(p.headers ?? {}) };
  const signedHeaders = Object.keys(headers).sort().join(';');
  const query: [string, string][] = [
    ...Object.entries(p.query ?? {}),
    ['X-Amz-Algorithm', ALGORITHM],
    ['X-Amz-Credential', `${p.credentials.accessKeyId}/${scope}`],
    ['X-Amz-Date', amzDate(p.now)],
    ['X-Amz-Expires', String(p.expiresInS)],
    ['X-Amz-SignedHeaders', signedHeaders],
  ];
  const c = canonicalRequest({
    method: p.method,
    url: p.url,
    query,
    headers,
    payloadHash: UNSIGNED_PAYLOAD,
  });
  const key = signingKey(
    p.credentials.secretAccessKey,
    amzDate(p.now).slice(0, 8),
    p.region,
    p.service,
  );
  const signature = createHmac('sha256', key)
    .update(stringToSign(p.now, scope, c.text))
    .digest('hex');
  const out = new URL(p.url.toString());
  out.search = `${canonicalQuery(query)}&X-Amz-Signature=${signature}`;
  return out.toString();
}

export interface SignRequestInput extends Region {
  method: string;
  url: URL;
  credentials: Credentials;
  now: Date;
  headers?: Readonly<Record<string, string>>;
  /** Hex SHA-256 of the body; EMPTY_SHA256 for no body. */
  payloadHash: string;
}

/** Header authentication: returns every header to send (host, x-amz-date, x-amz-content-sha256, authorization, ...). */
export function signRequest(p: SignRequestInput): Record<string, string> {
  const scope = scopeOf(p.now, p);
  const headers: Record<string, string> = {
    ...lower(p.headers ?? {}),
    host: p.url.host,
    'x-amz-content-sha256': p.payloadHash,
    'x-amz-date': amzDate(p.now),
  };
  const query = [...p.url.searchParams.entries()];
  const c = canonicalRequest({
    method: p.method,
    url: p.url,
    query,
    headers,
    payloadHash: p.payloadHash,
  });
  const key = signingKey(
    p.credentials.secretAccessKey,
    amzDate(p.now).slice(0, 8),
    p.region,
    p.service,
  );
  const signature = createHmac('sha256', key)
    .update(stringToSign(p.now, scope, c.text))
    .digest('hex');
  headers.authorization = `${ALGORITHM} Credential=${p.credentials.accessKeyId}/${scope}, SignedHeaders=${c.signedHeaders}, Signature=${signature}`;
  return headers;
}

function lower(h: Readonly<Record<string, string>>): Record<string, string> {
  return Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), v]));
}

export type PresignRejection =
  | 'missing_signature'
  | 'bad_algorithm'
  | 'unknown_key'
  | 'bad_scope'
  | 'bad_date'
  | 'bad_expires'
  | 'not_yet_valid'
  | 'expired'
  | 'missing_signed_header'
  | 'signature_mismatch';

export interface VerifyInput extends Region {
  method: string;
  url: URL;
  /** Headers as received (lower-case names). */
  headers: Readonly<Record<string, string | undefined>>;
  credentialsFor(accessKeyId: string): Credentials | undefined;
  now: Date;
  /** Longest validity accepted (R2 and S3: 7 days). */
  maxExpiresS: number;
  /** Clock skew tolerated for a URL dated in the future. */
  skewS?: number;
}

/**
 * Verifies a presigned URL as S3 does: algorithm, credential scope, date, expiry, and the signature
 * over the method, path, query and every signed header as received. A changed path (another key),
 * method, signed header value (e.g. Content-Length or Content-Type) or query fails.
 */
export function verifyPresigned(
  v: VerifyInput,
): { ok: true } | { ok: false; reason: PresignRejection } {
  const q = v.url.searchParams;
  const sig = q.get('X-Amz-Signature');
  if (sig === null) return { ok: false, reason: 'missing_signature' };
  if (q.get('X-Amz-Algorithm') !== ALGORITHM) return { ok: false, reason: 'bad_algorithm' };
  const cred = (q.get('X-Amz-Credential') ?? '').split('/');
  if (cred.length !== 5) return { ok: false, reason: 'bad_scope' };
  const [keyId, date, region, service, term] = cred as [string, string, string, string, string];
  const credentials = v.credentialsFor(keyId);
  if (credentials === undefined) return { ok: false, reason: 'unknown_key' };
  if (region !== v.region || service !== v.service || term !== 'aws4_request')
    return { ok: false, reason: 'bad_scope' };
  const at = parseAmzDate(q.get('X-Amz-Date') ?? '');
  if (at === undefined || amzDate(at).slice(0, 8) !== date)
    return { ok: false, reason: 'bad_date' };
  const expiresRaw = q.get('X-Amz-Expires') ?? '';
  const expires = /^\d{1,7}$/.test(expiresRaw) ? Number(expiresRaw) : NaN;
  if (!(expires >= 1 && expires <= v.maxExpiresS)) return { ok: false, reason: 'bad_expires' };
  const nowMs = v.now.getTime();
  if (at.getTime() - (v.skewS ?? 60) * 1000 > nowMs) return { ok: false, reason: 'not_yet_valid' };
  if (nowMs > at.getTime() + expires * 1000) return { ok: false, reason: 'expired' };

  const signedNames = (q.get('X-Amz-SignedHeaders') ?? '').split(';').filter(Boolean);
  if (!signedNames.includes('host')) return { ok: false, reason: 'missing_signed_header' };
  const headers: Record<string, string> = {};
  for (const n of signedNames) {
    const value = v.headers[n];
    if (value === undefined) return { ok: false, reason: 'missing_signed_header' };
    headers[n] = value;
  }
  const query = [...q.entries()].filter(([k]) => k !== 'X-Amz-Signature');
  const c = canonicalRequest({
    method: v.method,
    url: v.url,
    query,
    headers,
    payloadHash: UNSIGNED_PAYLOAD,
  });
  const key = signingKey(credentials.secretAccessKey, date, region, service);
  const expected = createHmac('sha256', key)
    .update(stringToSign(at, `${date}/${region}/${service}/aws4_request`, c.text))
    .digest();
  const given = /^[0-9a-f]{64}$/.test(sig) ? Buffer.from(sig, 'hex') : Buffer.alloc(0);
  if (given.length !== expected.length || !timingSafeEqual(given, expected))
    return { ok: false, reason: 'signature_mismatch' };
  return { ok: true };
}
