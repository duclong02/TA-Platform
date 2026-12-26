// The E2E stack is served over HTTPS (src/stack/tls.ts): WebKit drops `Secure` cookies, so the
// `__Host-` session cookie, on http://localhost. These tests cover the certificate, the storage TLS
// terminator and the origins the stack is built from.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { request } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import {
  APP_ORIGIN,
  BACKEND_ORIGIN,
  IGNORE_TLS_ERRORS,
  STORAGE_ORIGINS,
  STORAGE_TLS_ORIGIN,
  isLoopbackOrigin,
} from '../src/env.ts';
import { selfSignedCert, storageTlsProxy, type TlsFiles } from '../src/stack/tls.ts';

const listen = (s: Server): Promise<number> =>
  new Promise((r) => s.listen(0, '127.0.0.1', () => r((s.address() as AddressInfo).port)));

function send(
  port: number,
  method: string,
  path: string,
  headers: Record<string, string> = {},
  body?: string,
): Promise<{ status: number; headers: Record<string, unknown>; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request(
      // The certificate is self-signed for this run; the client of these tests accepts it.
      { host: '127.0.0.1', port, method, path, headers, rejectUnauthorized: false },
      (res) => {
        let text = '';
        res.on('data', (c: Buffer) => (text += c.toString()));
        res.on('end', () =>
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body: text }),
        );
      },
    );
    req.on('error', reject);
    req.end(body);
  });
}

describe('E2E origins', () => {
  it('serves the app and the signed storage URLs over HTTPS, on different hosts', () => {
    const app = new URL(APP_ORIGIN);
    const storage = new URL(STORAGE_TLS_ORIGIN);
    assert.equal(app.protocol, 'https:');
    assert.equal(storage.protocol, 'https:');
    // Cookies are scoped by host, not by port: the session cookie must never reach storage.
    assert.notEqual(storage.hostname, app.hostname);
    assert.deepEqual([...STORAGE_ORIGINS], [STORAGE_TLS_ORIGIN]);
    assert.ok(!STORAGE_ORIGINS.includes(BACKEND_ORIGIN));
  });
  it('accepts a self-signed certificate on loopback only, never on a deployed environment', () => {
    assert.equal(IGNORE_TLS_ERRORS, true);
    assert.equal(isLoopbackOrigin('https://localhost:18787'), true);
    assert.equal(isLoopbackOrigin('https://127.0.0.1:18443'), true);
    assert.equal(isLoopbackOrigin('https://staging.example.test'), false);
    assert.equal(isLoopbackOrigin('https://localhost.example.test'), false);
  });
});

describe('storage TLS terminator', () => {
  const seen: { method: string; url: string; host: string; body: string }[] = [];
  let dir: string;
  let files: TlsFiles;
  let upstream: Server;
  let proxy: ReturnType<typeof storageTlsProxy>;
  let port: number;

  before(async () => {
    dir = mkdtempSync(join(tmpdir(), 'tahub-e2e-tls-test-'));
    files = selfSignedCert(dir);
    upstream = createServer((req, res) => {
      let body = '';
      req.on('data', (c: Buffer) => (body += c.toString()));
      req.on('end', () => {
        seen.push({
          method: req.method ?? '',
          url: req.url ?? '',
          host: req.headers.host ?? '',
          body,
        });
        res.writeHead(201, { etag: '"synthetic"', 'access-control-allow-origin': APP_ORIGIN });
        res.end('stored');
      });
    });
    proxy = storageTlsProxy(files, await listen(upstream));
    port = await listen(proxy);
  });
  after(() => {
    proxy.closeAllConnections();
    proxy.close();
    upstream.closeAllConnections();
    upstream.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('writes a private key only its owner can read', () => {
    assert.equal(statSync(files.keyPath).mode & 0o077, 0);
  });
  it('forwards /__storage requests unchanged and returns status, headers and body', async () => {
    const res = await send(
      port,
      'PUT',
      '/__storage/bucket/incoming/a?X-Amz-Signature=synthetic',
      { 'content-type': 'application/pdf', 'content-length': '5' },
      'bytes',
    );
    assert.equal(res.status, 201);
    assert.equal(res.headers.etag, '"synthetic"');
    assert.equal(res.headers['access-control-allow-origin'], APP_ORIGIN);
    assert.equal(res.body, 'stored');
    assert.deepEqual(seen.at(-1), {
      method: 'PUT',
      url: '/__storage/bucket/incoming/a?X-Amz-Signature=synthetic',
      host: `127.0.0.1:${port}`,
      body: 'bytes',
    });
  });
  it('forwards nothing else: the API and test hooks are not reachable through it', async () => {
    const before = seen.length;
    for (const path of ['/api/v1/health', '/__test/clock', '/__storage-other/x', '/']) {
      assert.equal((await send(port, 'GET', path)).status, 404, path);
    }
    assert.equal(seen.length, before);
  });
});
