// T-033 storage adapter on the local stand-in, over real HTTP (TC-092, TC-108 and the link part of
// TC-049 that storage owns). A browser-like client PUTs/GETs the presigned URL from the frontend
// origin with no cookie. What staging alone can prove (real R2, its CORS, whether R2 itself honours
// a signed Content-Length) is in scripts/r2-presign-spike.mjs.
import { createServer } from 'node:net';
import { mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Clock, TestClock } from '../clock/clock.js';
import { boot, FRONTEND_ORIGIN, type Booted } from '../testing/boot.js';
import { LocalStorage } from './local-storage.js';
import {
  MAX_UPLOAD_BYTES,
  ObjectStorage,
  StorageKeyError,
  StorageRuleError,
  cvKey,
  incomingKey,
} from './object-storage.js';

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => {
      const a = s.address();
      s.close(() => resolve(typeof a === 'object' && a ? a.port : 0));
    });
  });
}

const PDF = Buffer.from('%PDF-1.4\n% SYNTHETIC TEST DATA\n%%EOF\n');
const SHA = 'a'.repeat(64);

describe('ObjectStorage: local stand-in over HTTP (T-033)', () => {
  let b: Booted;
  let storage: ObjectStorage;
  let clock: TestClock;
  let dir: string;
  const T0 = new Date('2026-12-16T09:00:00Z');

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'tahub-storage-it-'));
    const port = await freePort();
    b = await boot({
      env: {
        ENABLE_TEST_HOOKS: 'true',
        PORT: String(port),
        STORAGE_LOCAL_DIR: dir,
        STORAGE_PUBLIC_ORIGIN: `http://127.0.0.1:${port}`,
      },
    });
    await b.app.listen(port, '127.0.0.1');
    storage = b.app.get(ObjectStorage);
    clock = b.app.get(Clock) as TestClock;
  });
  afterAll(async () => {
    await b.close();
    rmSync(dir, { recursive: true, force: true });
  });
  beforeEach(() => clock.set(T0));

  const put = (url: string, body: Buffer, headers: Record<string, string>) =>
    fetch(url, {
      method: 'PUT',
      body: new Uint8Array(body),
      headers: { Origin: FRONTEND_ORIGIN, ...headers },
    });

  it('is the local adapter, and presigned URLs point at the declared origin, never /api', () => {
    expect(storage).toBeInstanceOf(LocalStorage);
    const t = storage.presignPut(incomingKey(randomUUID(), 0), {
      contentType: 'application/pdf',
      contentLength: PDF.length,
      ttlS: 600,
    });
    const u = new URL(t.url);
    expect(u.pathname.startsWith('/__storage/tahub-local-cv/incoming/')).toBe(true);
    expect(t.headers).toEqual({
      'Content-Type': 'application/pdf',
      'Content-Length': String(PDF.length),
    });
    expect(t.expiresAt.toISOString()).toBe('2026-12-16T09:10:00.000Z');
  });

  it('TC-092: the signed PUT stores the bytes in incoming/ (CORS from the app origin, no cookie)', async () => {
    const key = incomingKey(randomUUID(), 0);
    const t = storage.presignPut(key, {
      contentType: 'application/pdf',
      contentLength: PDF.length,
      ttlS: 600,
    });
    const pre = await fetch(t.url, {
      method: 'OPTIONS',
      headers: {
        Origin: FRONTEND_ORIGIN,
        'Access-Control-Request-Method': 'PUT',
        'Access-Control-Request-Headers': 'content-type',
      },
    });
    expect(pre.status).toBe(204);
    expect(pre.headers.get('access-control-allow-origin')).toBe(FRONTEND_ORIGIN);
    expect(pre.headers.get('access-control-allow-methods')).toBe('PUT, GET');
    expect(pre.headers.get('access-control-allow-credentials')).toBeNull();
    const res = await put(t.url, PDF, { 'Content-Type': 'application/pdf' });
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe(FRONTEND_ORIGIN);
    expect(await storage.head(key)).toMatchObject({
      size: PDF.length,
      contentType: 'application/pdf',
    });
    expect(await storage.get(key)).toEqual(PDF);
    expect(await storage.getRange(key, 0, 4)).toEqual(Buffer.from('%PDF-'));
    // Not in the CV area until completeCvUpload copies it (T-034).
    expect(await storage.list('cv/')).toEqual([]);
  });

  it('CORS preflight is refused for another origin, method or header', async () => {
    const t = storage.presignPut(incomingKey(randomUUID(), 0), {
      contentType: 'application/pdf',
      contentLength: 1,
      ttlS: 600,
    });
    const pre = (origin: string, method: string, headers = 'content-type') =>
      fetch(t.url, {
        method: 'OPTIONS',
        headers: {
          Origin: origin,
          'Access-Control-Request-Method': method,
          'Access-Control-Request-Headers': headers,
        },
      });
    expect((await pre('https://evil.example', 'PUT')).status).toBe(403);
    expect((await pre(FRONTEND_ORIGIN, 'DELETE')).status).toBe(403);
    expect((await pre(FRONTEND_ORIGIN, 'PUT', 'content-type,x-extra')).status).toBe(403);
  });

  it('TC-092/TC-108: another key, after expiry, without signature, other method or other type is refused', async () => {
    const key = incomingKey(randomUUID(), 0);
    const t = storage.presignPut(key, {
      contentType: 'application/pdf',
      contentLength: PDF.length,
      ttlS: 600,
    });
    const other = t.url.replace(/\/0\?/, '/1?');
    expect((await put(other, PDF, { 'Content-Type': 'application/pdf' })).status).toBe(403);
    expect(
      (await put(t.url.split('?')[0] as string, PDF, { 'Content-Type': 'application/pdf' })).status,
    ).toBe(403);
    expect((await put(t.url, PDF, { 'Content-Type': 'text/html' })).status).toBe(403);
    expect((await fetch(t.url)).status).toBe(403); // GET with the PUT URL
    clock.set(new Date(T0.getTime() + 600_001));
    const late = await put(t.url, PDF, { 'Content-Type': 'application/pdf' });
    expect(late.status).toBe(403);
    expect(await late.text()).toContain('AccessDenied');
    expect(await storage.head(key)).toBeNull();
  });

  it('TC-050 storage part: a body larger or smaller than the signed size is refused', async () => {
    const key = incomingKey(randomUUID(), 0);
    const t = storage.presignPut(key, {
      contentType: 'application/pdf',
      contentLength: 1000,
      ttlS: 600,
    });
    const bigger = await put(t.url, Buffer.alloc(12_000, 0x20), {
      'Content-Type': 'application/pdf',
    });
    expect(bigger.status).toBe(403);
    expect(await bigger.text()).toContain('SignatureDoesNotMatch');
    expect(
      (await put(t.url, Buffer.alloc(999, 0x20), { 'Content-Type': 'application/pdf' })).status,
    ).toBe(403);
    expect(await storage.head(key)).toBeNull();
    expect(
      (await put(t.url, Buffer.alloc(1000, 0x20), { 'Content-Type': 'application/pdf' })).status,
    ).toBe(200);
  });

  it('presign rules: 10 MiB exactly is signed, one byte more is not; uploads only to incoming/; TTL ≤ 7 days', async () => {
    const key = incomingKey(randomUUID(), 0);
    expect(() =>
      storage.presignPut(key, {
        contentType: 'application/pdf',
        contentLength: MAX_UPLOAD_BYTES,
        ttlS: 600,
      }),
    ).not.toThrow();
    expect(() =>
      storage.presignPut(key, {
        contentType: 'application/pdf',
        contentLength: MAX_UPLOAD_BYTES + 1,
        ttlS: 600,
      }),
    ).toThrow(StorageRuleError);
    expect(() =>
      storage.presignPut(cvKey(SHA, 'pdf'), {
        contentType: 'application/pdf',
        contentLength: 1,
        ttlS: 600,
      }),
    ).toThrow(StorageRuleError);
    expect(() => storage.presignGet(key, { ttlS: 8 * 86400 })).toThrow(StorageRuleError);
    expect(() => incomingKey('../../etc', 0)).toThrow(StorageKeyError);
    expect(() => incomingKey(randomUUID(), 50)).toThrow(StorageKeyError);
    await expect(storage.head('cv/../../x')).rejects.toThrow(StorageKeyError);
  });

  it('TC-049/TC-108 storage part: a GET link works inline until its expiry, not for another key', async () => {
    const key = cvKey(SHA, 'pdf');
    await storage.put(key, PDF, 'application/pdf');
    const link = storage.presignGet(key, { ttlS: 300, contentType: 'application/pdf' });
    expect(link.expiresAt.getTime() - T0.getTime()).toBe(300_000);
    const ok = await fetch(link.url, { headers: { Origin: FRONTEND_ORIGIN } });
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-disposition')).toBe('inline');
    expect(ok.headers.get('content-type')).toBe('application/pdf');
    expect(Buffer.from(await ok.arrayBuffer())).toEqual(PDF);
    // Bearer link: repeated use works within the TTL; no cookie is involved.
    expect((await fetch(link.url)).status).toBe(200);
    expect((await fetch(link.url.replace('a'.repeat(64), 'b'.repeat(64)))).status).toBe(403);
    expect((await fetch(link.url.split('?')[0] as string)).status).toBe(403);
    expect((await fetch(link.url, { method: 'PUT', body: 'x' })).status).toBe(403);
    clock.set(new Date(T0.getTime() + 300_001));
    expect((await fetch(link.url)).status).toBe(403);
  });

  it('copy, list and delete (idempotent); the incoming area is not readable without a signature', async () => {
    const uploadId = randomUUID();
    const a = incomingKey(uploadId, 0);
    const c = cvKey('c'.repeat(64), 'pdf');
    await storage.put(a, PDF, 'application/pdf');
    expect(
      (
        await fetch(
          `http://127.0.0.1:${new URL(storage.presignGet(a, { ttlS: 60 }).url).port}/__storage/tahub-local-cv/${a}`,
        )
      ).status,
    ).toBe(403);
    await storage.copy(a, c);
    expect((await storage.list(`incoming/${uploadId}/`)).map((o) => o.key)).toEqual([a]);
    expect((await storage.list('cv/')).map((o) => o.key)).toContain(c);
    expect((await storage.list('incoming/')).find((o) => o.key === a)).toMatchObject({
      size: PDF.length,
      lastModified: T0,
    });
    await storage.delete(a);
    await storage.delete(a);
    expect(await storage.head(a)).toBeNull();
    expect(await storage.get(c)).toEqual(PDF);
    await expect(storage.list('../')).rejects.toThrow(StorageRuleError);
    // No temp files are left behind.
    expect(
      readdirSync(join(dir, 'tahub-local-cv', 'cv')).filter((f) => f.endsWith('.tmp')),
    ).toEqual([]);
  });

  it('the stand-in is not mounted for the worker role', async () => {
    const w = await boot({ env: { ROLE: 'worker', STORAGE_LOCAL_DIR: dir } });
    try {
      const { default: request } = await import('supertest');
      const res = await request(w.server).put('/__storage/tahub-local-cv/incoming/x/0');
      expect(res.status).toBe(404);
    } finally {
      await w.close();
    }
  });
});
