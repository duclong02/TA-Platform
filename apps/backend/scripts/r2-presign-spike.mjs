#!/usr/bin/env node
/* global fetch, setTimeout, TextEncoder */
// T-033 spike (ADR-0010 "Consequences", R-009): does R2 refuse a PUT whose body is larger or
// smaller than the signed Content-Length? Also records expiry and the CORS preflight. Run against
// STAGING only, after `pnpm --filter @tahub/backend build`:
//
//   node apps/backend/scripts/r2-presign-spike.mjs --env stg \
//     --secrets /path/to/worker-or-api-secret.json --account <R2 account id> \
//     --bucket tahub-stg-cv --origin https://<staging frontend origin>
//
// The secret file is the runtime one ({"r2AccessKeyId": ..., "r2SecretAccessKey": ...}); nothing
// is printed from it. Bodies are synthetic bytes; every object written is deleted at the end.
// Output: one JSON document with the HTTP status of each case, for the CTO to append to ADR-0010.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';

const dist = fileURLToPath(new URL('../dist/storage/sigv4.js', import.meta.url));
const { presignUrl, signRequest, EMPTY_SHA256 } = await import(dist);

const args = new Map();
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i], process.argv[i + 1]);
const need = (k) => {
  const v = args.get(k);
  if (!v) {
    console.error(`missing ${k}`);
    process.exit(2);
  }
  return v;
};
if (need('--env') !== 'stg') {
  console.error('the spike runs against staging only (--env stg)');
  process.exit(2);
}
const secrets = JSON.parse(readFileSync(need('--secrets'), 'utf8'));
const credentials = {
  accessKeyId: secrets.r2AccessKeyId,
  secretAccessKey: secrets.r2SecretAccessKey,
};
const account = need('--account');
const bucket = need('--bucket');
const origin = need('--origin');
const endpoint = `https://${account}.r2.cloudflarestorage.com`;
const R = { region: 'auto', service: 's3' };
const uploadId = randomUUID();
const keys = [];

function objectUrl(index) {
  const key = `incoming/${uploadId}/${index}`;
  keys.push(key);
  return new URL(`${endpoint}/${bucket}/${key}`);
}

function presignPut(url, signLength, ttl = 600) {
  const headers = { 'content-type': 'application/pdf' };
  if (signLength !== undefined) headers['content-length'] = String(signLength);
  return presignUrl({
    ...R,
    method: 'PUT',
    url,
    credentials,
    now: new Date(),
    expiresInS: ttl,
    headers,
  });
}

async function put(url, size) {
  const body = new Uint8Array(size).fill(0x20);
  body.set(new TextEncoder().encode('%PDF-1.4 SYNTHETIC TEST DATA'));
  const res = await fetch(url, {
    method: 'PUT',
    body,
    headers: { 'content-type': 'application/pdf' },
  });
  const text = await res.text();
  return { status: res.status, code: /<Code>([^<]+)<\/Code>/.exec(text)?.[1] ?? null };
}

const results = {};
results.exactSignedLength = await put(presignPut(objectUrl(0), 1024), 1024);
results.bodyLargerThanSigned = await put(presignPut(objectUrl(1), 1024), 2048);
results.bodySmallerThanSigned = await put(presignPut(objectUrl(2), 1024), 512);
results.lengthNotSigned_control = await put(presignPut(objectUrl(3), undefined), 2048);
const expiring = presignPut(objectUrl(4), 1024, 1);
await new Promise((r) => setTimeout(r, 2500));
results.afterExpiry = await put(expiring, 1024);
const pre = await fetch(presignPut(objectUrl(5), 1024), {
  method: 'OPTIONS',
  headers: {
    Origin: origin,
    'Access-Control-Request-Method': 'PUT',
    'Access-Control-Request-Headers': 'content-type',
  },
});
results.corsPreflight = {
  status: pre.status,
  allowOrigin: pre.headers.get('access-control-allow-origin'),
  allowMethods: pre.headers.get('access-control-allow-methods'),
  allowHeaders: pre.headers.get('access-control-allow-headers'),
  allowCredentials: pre.headers.get('access-control-allow-credentials'),
};

// What is stored after each case, then clean up.
results.stored = {};
for (const key of keys) {
  const url = new URL(`${endpoint}/${bucket}/${key}`);
  const h = signRequest({
    ...R,
    method: 'HEAD',
    url,
    credentials,
    now: new Date(),
    payloadHash: EMPTY_SHA256,
  });
  delete h.host;
  const head = await fetch(url, { method: 'HEAD', headers: h });
  results.stored[key.split('/').pop()] =
    head.status === 200 ? Number(head.headers.get('content-length')) : null;
  const d = signRequest({
    ...R,
    method: 'DELETE',
    url,
    credentials,
    now: new Date(),
    payloadHash: EMPTY_SHA256,
  });
  delete d.host;
  await fetch(url, { method: 'DELETE', headers: d });
}
console.log(JSON.stringify({ env: 'stg', at: new Date().toISOString(), results }, null, 2));
