// HTTPS for the local E2E stack. The session cookie is `__Host-`/`Secure` (ADR-0015), and WebKit
// drops such a cookie on http://localhost (Chromium keeps it), so both the Worker (`wrangler dev`)
// and the signed storage URLs are served over TLS. Storage too, because WebKit blocks an HTTPS
// page from fetching or framing http://127.0.0.1 (mixed content).
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { request } from 'node:http';
import { createServer, type Server } from 'node:https';
import { join } from 'node:path';

export interface TlsFiles {
  keyPath: string;
  certPath: string;
}

/** A throwaway certificate for localhost and 127.0.0.1, written into `dir` (needs `openssl`). */
export function selfSignedCert(dir: string): TlsFiles {
  const keyPath = join(dir, 'tls-key.pem');
  const certPath = join(dir, 'tls-cert.pem');
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      keyPath,
      '-out',
      certPath,
      '-days',
      '2',
      '-subj',
      '/CN=localhost',
      '-addext',
      'subjectAltName=DNS:localhost,IP:127.0.0.1',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );
  return { keyPath, certPath };
}

/**
 * TLS in front of the backend's local storage stand-in (the backend itself speaks plain HTTP).
 * Only `/__storage/` is forwarded, like the R2 bucket it stands in for: pages cannot reach the API
 * or the test hooks through this origin. Method, path, headers and body pass through unchanged.
 */
export function storageTlsProxy(files: TlsFiles, backendPort: number): Server {
  return createServer(
    { key: readFileSync(files.keyPath), cert: readFileSync(files.certPath) },
    (req, res) => {
      if (!req.url?.startsWith('/__storage/')) {
        res.writeHead(404).end();
        return;
      }
      const upstream = request(
        {
          host: '127.0.0.1',
          port: backendPort,
          method: req.method,
          path: req.url,
          headers: req.headers,
        },
        (answer) => {
          res.writeHead(answer.statusCode ?? 502, answer.headers);
          answer.pipe(res);
        },
      );
      upstream.on('error', () => {
        if (res.headersSent) res.destroy();
        else res.writeHead(502).end();
      });
      req.pipe(upstream);
    },
  );
}
