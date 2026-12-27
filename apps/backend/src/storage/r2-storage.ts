// Cloudflare R2 adapter (T-033, ADR-0005, ADR-0010). S3 API, path-style, region `auto`
// (https://developers.cloudflare.com/r2/api/s3/api/). Presigned URLs work only on
// <ACCOUNT_ID>.r2.cloudflarestorage.com, not on custom domains
// (https://developers.cloudflare.com/r2/api/s3/presigned-urls/). Server-side calls use header
// authentication with the backend's R2 token (from the mounted secret file, never the environment).
// Not reachable from CI: signing is unit-tested against the AWS vectors (sigv4.spec.ts) and the
// request shapes against a recording fetch (r2-storage.spec.ts); the real behaviour (CORS, the
// signed Content-Length question of ADR-0010) is proven only on staging (scripts/r2-presign-spike.mjs).
import type { Clock } from '../clock/clock.js';
import {
  ObjectStorage,
  StorageError,
  StorageRuleError,
  assertKey,
  checkPut,
  checkTtl,
  MAX_READ_BYTES,
  type ListedObject,
  type ObjectHead,
  type PresignGetInput,
  type PresignPutInput,
  type PresignedGet,
  type PresignedPut,
} from './object-storage.js';
import {
  EMPTY_SHA256,
  presignUrl,
  sha256Hex,
  signRequest,
  uriEncode,
  type Credentials,
} from './sigv4.js';

export type FetchFn = (url: string, init: RequestInit) => Promise<Response>;

export interface R2Options {
  /** `https://<account>.r2.cloudflarestorage.com` (or STORAGE_ENDPOINT). No trailing slash. */
  endpoint: string;
  bucket: string;
  credentials: Credentials;
  clock: Clock;
  fetch?: FetchFn;
  /** Per-call timeout. */
  timeoutMs?: number;
}

const REGION = { region: 'auto', service: 's3' };
const PREFIXES = /^(?:incoming\/|cv\/|incoming\/[0-9a-f-]{36}\/)$/;

export function xmlText(xml: string, tag: string): string | undefined {
  const m = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(xml);
  return m ? decodeXml(m[1] as string) : undefined;
}

function decodeXml(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, '&');
}

export class R2Storage extends ObjectStorage {
  readonly kind = 'r2' as const;
  private readonly fetchFn: FetchFn;

  constructor(private readonly o: R2Options) {
    super();
    this.fetchFn = o.fetch ?? ((url, init) => fetch(url, init));
  }

  private objectUrl(key: string): URL {
    return new URL(
      `${this.o.endpoint}/${uriEncode(this.o.bucket)}/${uriEncode(assertKey(key), false)}`,
    );
  }

  presignPut(key: string, p: PresignPutInput): PresignedPut {
    checkPut(key, p);
    const now = this.o.clock.now();
    const headers = { 'Content-Type': p.contentType, 'Content-Length': String(p.contentLength) };
    const url = presignUrl({
      ...REGION,
      method: 'PUT',
      url: this.objectUrl(key),
      credentials: this.o.credentials,
      now,
      expiresInS: p.ttlS,
      headers,
    });
    return { url, headers, expiresAt: new Date(now.getTime() + p.ttlS * 1000) };
  }

  presignGet(key: string, p: PresignGetInput): PresignedGet {
    checkTtl(p.ttlS);
    const now = this.o.clock.now();
    const query: Record<string, string> = { 'response-content-disposition': 'inline' };
    if (p.contentType !== undefined) query['response-content-type'] = p.contentType;
    const url = presignUrl({
      ...REGION,
      method: 'GET',
      url: this.objectUrl(key),
      credentials: this.o.credentials,
      now,
      expiresInS: p.ttlS,
      query,
    });
    return { url, expiresAt: new Date(now.getTime() + p.ttlS * 1000) };
  }

  private async call(
    operation: string,
    method: string,
    url: URL,
    opts: { headers?: Record<string, string>; body?: Buffer; ok?: number[] } = {},
  ): Promise<Response> {
    const payloadHash = opts.body ? sha256Hex(opts.body) : EMPTY_SHA256;
    const headers = signRequest({
      ...REGION,
      method,
      url,
      credentials: this.o.credentials,
      now: this.o.clock.now(),
      headers: opts.headers,
      payloadHash,
    });
    delete headers.host; // fetch sets Host from the URL
    let res: Response;
    try {
      res = await this.fetchFn(url.toString(), {
        method,
        headers,
        body: opts.body ? new Uint8Array(opts.body) : undefined,
        signal: AbortSignal.timeout(this.o.timeoutMs ?? 20_000),
      });
    } catch {
      throw new StorageError(operation, undefined, 'network');
    }
    if (!(opts.ok ?? [200]).includes(res.status)) {
      const text = method === 'HEAD' ? '' : await res.text().catch(() => '');
      throw new StorageError(operation, res.status, xmlText(text, 'Code'));
    }
    return res;
  }

  async head(key: string): Promise<ObjectHead | null> {
    const res = await this.call('head', 'HEAD', this.objectUrl(key), { ok: [200, 404] });
    if (res.status === 404) return null;
    return {
      size: Number(res.headers.get('content-length') ?? '0'),
      contentType: res.headers.get('content-type') ?? undefined,
      lastModified: new Date(res.headers.get('last-modified') ?? 0),
    };
  }

  async getRange(key: string, start: number, end: number): Promise<Buffer> {
    if (!(Number.isSafeInteger(start) && Number.isSafeInteger(end) && start >= 0 && end >= start))
      throw new StorageRuleError('range');
    const res = await this.call('getRange', 'GET', this.objectUrl(key), {
      headers: { range: `bytes=${start}-${end}` },
      ok: [200, 206],
    });
    const buf = Buffer.from(await res.arrayBuffer());
    // A 200 means the server ignored the range: keep the asked part only.
    return res.status === 200 ? buf.subarray(start, end + 1) : buf;
  }

  async get(key: string): Promise<Buffer> {
    const res = await this.call('get', 'GET', this.objectUrl(key));
    const declared = Number(res.headers.get('content-length') ?? '0');
    if (declared > MAX_READ_BYTES) {
      await res.body?.cancel();
      throw new StorageRuleError('object too large to read');
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_READ_BYTES) throw new StorageRuleError('object too large to read');
    return buf;
  }

  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    await this.call('put', 'PUT', this.objectUrl(key), {
      headers: { 'content-type': contentType },
      body,
    });
  }

  async copy(from: string, to: string): Promise<void> {
    // CopyObject: a PUT on the destination naming the source (bucket/key, URL-encoded).
    const source = `/${uriEncode(this.o.bucket)}/${uriEncode(assertKey(from), false)}`;
    await this.call('copy', 'PUT', this.objectUrl(to), {
      headers: { 'x-amz-copy-source': source },
    });
  }

  async delete(key: string): Promise<void> {
    await this.call('delete', 'DELETE', this.objectUrl(key), { ok: [200, 204, 404] });
  }

  async list(prefix: string): Promise<ListedObject[]> {
    if (!PREFIXES.test(prefix)) throw new StorageRuleError('prefix');
    const out: ListedObject[] = [];
    let token: string | undefined;
    for (let page = 0; page < 10_000; page++) {
      const url = new URL(`${this.o.endpoint}/${uriEncode(this.o.bucket)}`);
      url.searchParams.set('list-type', '2');
      url.searchParams.set('prefix', prefix);
      if (token !== undefined) url.searchParams.set('continuation-token', token);
      const xml = await (await this.call('list', 'GET', url)).text();
      for (const m of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
        const c = m[1] as string;
        out.push({
          key: xmlText(c, 'Key') ?? '',
          size: Number(xmlText(c, 'Size') ?? '0'),
          lastModified: new Date(xmlText(c, 'LastModified') ?? 0),
        });
      }
      if (xmlText(xml, 'IsTruncated') !== 'true') return out;
      token = xmlText(xml, 'NextContinuationToken');
      if (token === undefined) return out;
    }
    return out;
  }
}
