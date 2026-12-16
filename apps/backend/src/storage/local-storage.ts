// Local storage stand-in (T-033): files on disk plus an S3-style endpoint for presigned PUT/GET,
// served by the backend itself at <STORAGE_PUBLIC_ORIGIN>/__storage/<bucket>/<key>. For local
// development, CI and the E2E stack only; refused when APP_ENV is staging or production
// (config.ts). It applies the rules R2 is expected to apply:
// - presigned URLs are verified with SigV4 exactly as S3 does (sigv4.ts): expiry, key (path),
//   method and every signed header, so a body whose Content-Length differs from the signed,
//   declared size is refused (403 SignatureDoesNotMatch) and a URL cannot be used for another key;
// - CORS like the bucket rule of ADR-0010: PUT/GET from the frontend origin, header content-type,
//   no credentials; a request needs no cookie (the signature is the only authority);
// - only generated keys (object-storage.ts) exist, so a request path can never leave the root.
// What only staging can prove: whether R2 itself refuses a body larger or smaller than the signed
// Content-Length (ADR-0010 "Consequences", scripts/r2-presign-spike.mjs) and R2's real CORS.
import { randomBytes, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import {
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
  open,
  copyFile,
} from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import type { NextFunction, Request, Response } from 'express';
import type { Clock } from '../clock/clock.js';
import {
  INCOMING_PREFIX,
  MAX_PRESIGN_TTL_S,
  MAX_READ_BYTES,
  MAX_UPLOAD_BYTES,
  ObjectStorage,
  StorageRuleError,
  assertKey,
  checkPut,
  checkTtl,
  isValidKey,
  type ListedObject,
  type ObjectHead,
  type PresignGetInput,
  type PresignPutInput,
  type PresignedGet,
  type PresignedPut,
} from './object-storage.js';
import { presignUrl, uriEncode, verifyPresigned, type Credentials } from './sigv4.js';

/** Mount path of the stand-in's presigned endpoint (never under /api, so no proxy secret applies). */
export const LOCAL_STORAGE_PATH = '/__storage';
const REGION = { region: 'auto', service: 's3' };
const PREFIXES = /^(?:incoming\/|cv\/|incoming\/[0-9a-f-]{36}\/)$/;

export interface LocalStorageOptions {
  /** Directory that holds the bucket (shared by the api and a local worker process). */
  dir: string;
  bucket: string;
  /** Origin written into presigned URLs, e.g. http://127.0.0.1:8080 (the backend's own origin). */
  publicOrigin: string;
  /** Origins allowed by CORS (the frontend origin, like the R2 bucket rule of ADR-0010). */
  corsOrigins: readonly string[];
  clock: Clock;
}

interface Meta {
  contentType?: string;
  size: number;
  lastModified: string;
}

function s3Error(res: Response, status: number, code: string): void {
  res
    .status(status)
    .type('application/xml')
    .send(`<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code></Error>`);
}

export class LocalStorage extends ObjectStorage {
  readonly kind = 'local' as const;
  /** Per-process signing credential: never configured, never stored, useless outside this process. */
  private readonly credentials: Credentials = {
    accessKeyId: `LOCAL${randomBytes(8).toString('hex').toUpperCase()}`,
    secretAccessKey: randomBytes(32).toString('base64url'),
  };
  private readonly root: string;

  constructor(private readonly o: LocalStorageOptions) {
    super();
    this.root = join(o.dir, o.bucket);
  }

  private file(key: string): string {
    return join(this.root, ...assertKey(key).split('/'));
  }

  private url(key: string): URL {
    return new URL(
      `${this.o.publicOrigin}${LOCAL_STORAGE_PATH}/${uriEncode(this.o.bucket)}/${uriEncode(assertKey(key), false)}`,
    );
  }

  presignPut(key: string, p: PresignPutInput): PresignedPut {
    checkPut(key, p);
    const now = this.o.clock.now();
    const headers = { 'Content-Type': p.contentType, 'Content-Length': String(p.contentLength) };
    const url = presignUrl({
      ...REGION,
      method: 'PUT',
      url: this.url(key),
      credentials: this.credentials,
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
      url: this.url(key),
      credentials: this.credentials,
      now,
      expiresInS: p.ttlS,
      query,
    });
    return { url, expiresAt: new Date(now.getTime() + p.ttlS * 1000) };
  }

  private async meta(key: string): Promise<Meta | null> {
    const f = this.file(key); // throws StorageKeyError for a key outside the rules
    try {
      return JSON.parse(await readFile(`${f}.meta.json`, 'utf8')) as Meta;
    } catch {
      return null;
    }
  }

  private async writeMeta(key: string, m: Meta): Promise<void> {
    const tmp = `${this.file(key)}.meta.json.${randomUUID()}.tmp`;
    await writeFile(tmp, JSON.stringify(m));
    await rename(tmp, `${this.file(key)}.meta.json`);
  }

  async head(key: string): Promise<ObjectHead | null> {
    const m = await this.meta(key);
    if (m === null) return null;
    try {
      await stat(this.file(key));
    } catch {
      return null;
    }
    return { size: m.size, contentType: m.contentType, lastModified: new Date(m.lastModified) };
  }

  async getRange(key: string, start: number, end: number): Promise<Buffer> {
    if (!(Number.isSafeInteger(start) && Number.isSafeInteger(end) && start >= 0 && end >= start))
      throw new StorageRuleError('range');
    const fh = await open(this.file(key), 'r');
    try {
      const buf = Buffer.alloc(end - start + 1);
      const { bytesRead } = await fh.read(buf, 0, buf.length, start);
      return buf.subarray(0, bytesRead);
    } finally {
      await fh.close();
    }
  }

  async get(key: string): Promise<Buffer> {
    const s = await stat(this.file(key));
    if (s.size > MAX_READ_BYTES) throw new StorageRuleError('object too large to read');
    return readFile(this.file(key));
  }

  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    const f = this.file(key);
    await mkdir(dirname(f), { recursive: true });
    const tmp = `${f}.${randomUUID()}.tmp`;
    await writeFile(tmp, body);
    await rename(tmp, f);
    await this.writeMeta(key, {
      contentType,
      size: body.length,
      lastModified: this.o.clock.now().toISOString(),
    });
  }

  async copy(from: string, to: string): Promise<void> {
    const m = await this.meta(from);
    const t = this.file(to);
    await mkdir(dirname(t), { recursive: true });
    const tmp = `${t}.${randomUUID()}.tmp`;
    await copyFile(this.file(from), tmp);
    await rename(tmp, t);
    await this.writeMeta(to, {
      contentType: m?.contentType,
      size: m?.size ?? (await stat(t)).size,
      lastModified: this.o.clock.now().toISOString(),
    });
  }

  async delete(key: string): Promise<void> {
    await rm(this.file(key), { force: true });
    await rm(`${this.file(key)}.meta.json`, { force: true });
  }

  async list(prefix: string): Promise<ListedObject[]> {
    if (!PREFIXES.test(prefix)) throw new StorageRuleError('prefix');
    const out: ListedObject[] = [];
    const walk = async (dir: string, rel: string): Promise<void> => {
      let entries;
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        const key = rel === '' ? e.name : `${rel}/${e.name}`;
        if (e.isDirectory()) await walk(join(dir, e.name), key);
        else if (isValidKey(key) && key.startsWith(prefix)) {
          const h = await this.head(key);
          if (h) out.push({ key, size: h.size, lastModified: h.lastModified });
        }
      }
    };
    await walk(this.root, '');
    return out.sort((a, b) => (a.key < b.key ? -1 : 1));
  }

  // ---------------------------------------------------------------- the presigned endpoint

  private cors(req: Request, res: Response): void {
    const origin = req.headers.origin;
    if (typeof origin === 'string' && this.o.corsOrigins.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Expose-Headers', 'ETag');
    }
  }

  /** Express middleware for LOCAL_STORAGE_PATH. Mounted before any body parser (bootstrap.ts). */
  handler(): (req: Request, res: Response, next: NextFunction) => void {
    return (req, res, next) => {
      this.serve(req, res).catch(next);
    };
  }

  private async serve(req: Request, res: Response): Promise<void> {
    res.setHeader('Cache-Control', 'no-store');
    this.cors(req, res);
    // req.path is relative to the mount: /<bucket>/<key>
    const parts = req.path.split('/').filter((p) => p !== '');
    const bucket = decodeURIComponent(parts[0] ?? '');
    let key: string;
    try {
      key = parts.slice(1).map(decodeURIComponent).join('/');
    } catch {
      return s3Error(res, 400, 'InvalidURI');
    }
    if (bucket !== this.o.bucket) return s3Error(res, 404, 'NoSuchBucket');
    if (!isValidKey(key)) return s3Error(res, 404, 'NoSuchKey');

    if (req.method === 'OPTIONS') {
      const origin = req.headers.origin;
      const method = String(req.headers['access-control-request-method'] ?? '');
      const asked = String(req.headers['access-control-request-headers'] ?? '')
        .split(',')
        .map((h) => h.trim().toLowerCase())
        .filter(Boolean);
      if (
        typeof origin !== 'string' ||
        !this.o.corsOrigins.includes(origin) ||
        !['PUT', 'GET'].includes(method) ||
        asked.some((h) => h !== 'content-type')
      )
        return s3Error(res, 403, 'CORSResponse');
      res.setHeader('Access-Control-Allow-Methods', 'PUT, GET');
      res.setHeader('Access-Control-Allow-Headers', 'content-type');
      res.setHeader('Access-Control-Max-Age', '600');
      res.status(204).end();
      return;
    }
    if (req.method !== 'PUT' && req.method !== 'GET') return s3Error(res, 405, 'MethodNotAllowed');

    const url = new URL(req.originalUrl, this.o.publicOrigin);
    const headers: Record<string, string | undefined> = {};
    for (const [k, v] of Object.entries(req.headers))
      headers[k] = Array.isArray(v) ? v.join(',') : v;
    // The signature was made for the public origin's host.
    headers.host = new URL(this.o.publicOrigin).host;
    const v = verifyPresigned({
      ...REGION,
      method: req.method,
      url,
      headers,
      credentialsFor: (id) => (id === this.credentials.accessKeyId ? this.credentials : undefined),
      now: this.o.clock.now(),
      maxExpiresS: MAX_PRESIGN_TTL_S,
    });
    if (!v.ok) {
      return s3Error(
        res,
        403,
        v.reason === 'signature_mismatch' ? 'SignatureDoesNotMatch' : 'AccessDenied',
      );
    }

    if (req.method === 'GET') {
      const m = await this.head(key);
      if (m === null) return s3Error(res, 404, 'NoSuchKey');
      res.setHeader(
        'Content-Type',
        url.searchParams.get('response-content-type') ??
          m.contentType ??
          'application/octet-stream',
      );
      const disposition = url.searchParams.get('response-content-disposition');
      if (disposition !== null) res.setHeader('Content-Disposition', disposition);
      res.setHeader('Content-Length', String(m.size));
      res.status(200).send(await this.get(key));
      return;
    }

    // PUT: uploads only into incoming/, at most 10 MiB, exactly Content-Length bytes.
    if (!key.startsWith(INCOMING_PREFIX)) return s3Error(res, 403, 'AccessDenied');
    const declared = Number(headers['content-length'] ?? NaN);
    if (!Number.isSafeInteger(declared)) return s3Error(res, 411, 'MissingContentLength');
    if (declared > MAX_UPLOAD_BYTES) return s3Error(res, 400, 'EntityTooLarge');
    const f = this.file(key);
    await mkdir(dirname(f), { recursive: true });
    const tmp = `${f}.${randomUUID()}.tmp`;
    let seen = 0;
    const counter = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        seen += chunk.length;
        cb(seen > MAX_UPLOAD_BYTES ? new Error('too large') : null, chunk);
      },
    });
    try {
      await pipeline(req, counter, createWriteStream(tmp));
    } catch {
      await rm(tmp, { force: true });
      return s3Error(res, 400, 'IncompleteBody');
    }
    if (seen !== declared) {
      await rm(tmp, { force: true });
      return s3Error(res, 400, 'IncompleteBody');
    }
    await rename(tmp, f);
    await this.writeMeta(key, {
      contentType: headers['content-type'],
      size: seen,
      lastModified: this.o.clock.now().toISOString(),
    });
    res.setHeader('ETag', `"${randomUUID()}"`);
    res.status(200).end();
  }
}
