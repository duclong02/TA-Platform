// T-075 / TC-116: an HTTP/2 front on loopback for scripts/lhci.mjs --http2. `wrangler dev` speaks
// HTTP/1.1 only, while Cloudflare's edge, which serves the deployed app, speaks HTTP/2 or later.
// The difference (six connections and as many TLS handshakes against one) is most of a second of
// simulated load time, so both are measured. It changes the protocol and nothing else.
/* global URL */
import { readFileSync } from 'node:fs';
import { createSecureServer } from 'node:http2';
import { Agent, request } from 'node:https';

const HOP_BY_HOP = ['connection', 'keep-alive', 'transfer-encoding', 'upgrade'];

export function requestHeaders(headers, { front, app }) {
  const out = Object.fromEntries(Object.entries(headers).filter(([k]) => !k.startsWith(':')));
  out.host = new URL(app).host;
  if (out.origin === front) out.origin = app;
  return out;
}

export function responseHeaders(status, headers) {
  const kept = Object.entries(headers).filter(([k]) => !HOP_BY_HOP.includes(k));
  return { ':status': status, ...Object.fromEntries(kept) };
}

/**
 * Listens on `port` and forwards to the stack at `app`, whose certificate is verified against
 * `ca`. `cert` is the front's own (`{ keyPath, certPath }`).
 */
export async function startH2Front({ port, app, ca, cert }) {
  const front = `https://localhost:${port}`;
  const server = createSecureServer({
    key: readFileSync(cert.keyPath),
    cert: readFileSync(cert.certPath),
  });
  const agent = new Agent({ keepAlive: true, ca });
  const sessions = new Set();
  server.on('session', (s) => {
    sessions.add(s);
    s.on('close', () => sessions.delete(s));
  });
  server.on('stream', (stream, headers) => {
    const upstream = request(
      {
        agent,
        host: '127.0.0.1',
        port: new URL(app).port,
        servername: 'localhost',
        method: headers[':method'],
        path: headers[':path'],
        headers: requestHeaders(headers, { front, app }),
      },
      (res) => {
        if (stream.destroyed) return void res.resume();
        stream.respond(responseHeaders(res.statusCode, res.headers));
        res.pipe(stream);
      },
    );
    upstream.on('error', () => stream.close());
    stream.on('error', () => upstream.destroy());
    stream.pipe(upstream);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return {
    origin: front,
    close() {
      agent.destroy();
      sessions.forEach((s) => s.destroy());
      server.close();
    },
  };
}
