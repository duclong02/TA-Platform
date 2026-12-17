// The whole INT-006 backend chain over HTTP, as the browser will drive it once T-040 exists:
// createCvUpload → PUT to the presigned URL (stand-in, from the frontend origin, no cookie) →
// completeCvUpload (202) → in-process queue → real RulesParser → getParseItem polled until PARSED;
// a CV without contacts ends FAILED / CONTACT_MISSING (INT-006.5f); the same file again is
// DUPLICATE_FILE (INT-006.4s). Synthetic fixtures only (synthdata cvs --defects).
import { readFileSync } from 'node:fs';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import request from 'supertest';
import { boot, FRONTEND_ORIGIN, viaWorker, type Booted } from '../testing/boot.js';
import { createResponseValidator } from '../testing/contract.js';
import { sessionCookieFor } from '../testing/sessions.js';
import { cvFixtures, truth } from '../testing/synthdata.js';

const url = process.env.INT_DATABASE_URL as string;
const contract = createResponseValidator();
let b: Booted;
let pgc: pg.Client;
let dir: string;
let cvs: string;
let cookie: { Cookie: string };
let userId: string;

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => {
      const a = s.address();
      s.close(() => resolve(typeof a === 'object' && a ? a.port : 0));
    });
  });
}

beforeAll(async () => {
  cvs = cvFixtures();
  pgc = new pg.Client({ connectionString: url });
  await pgc.connect();
  dir = mkdtempSync(join(tmpdir(), 'tahub-chain-it-'));
  const port = await freePort();
  b = await boot({
    env: {
      PORT: String(port),
      STORAGE_LOCAL_DIR: dir,
      STORAGE_PUBLIC_ORIGIN: `http://127.0.0.1:${port}`,
      QUEUE_ADAPTER: 'memory',
    },
    secrets: { databaseUrl: url },
  });
  await b.app.listen(port, '127.0.0.1');
  const u = await pgc.query(
    `INSERT INTO users (email, display_name, role, status) VALUES ('chain.user@example.test', 'Người Thử Chuỗi', 'RECRUITER', 'active') RETURNING id`,
  );
  userId = u.rows[0].id;
  cookie = await sessionCookieFor(pgc, userId);
}, 300_000);
afterAll(async () => {
  await b.close();
  await pgc.query(`DELETE FROM parse_items; DELETE FROM uploads; DELETE FROM cv_files;`);
  await pgc.query(`DELETE FROM sessions WHERE user_id = $1`, [userId]);
  await pgc.query(`DELETE FROM users WHERE id = $1`, [userId]);
  await pgc.end();
  rmSync(dir, { recursive: true, force: true });
});

async function upload(id: string) {
  const t = truth(cvs, id);
  const bytes = readFileSync(join(cvs, t.file));
  const created = await request(b.server)
    .post('/api/v1/cv-uploads')
    .set({ ...viaWorker, ...cookie })
    .send({
      kind: 'document',
      files: [{ fileName: t.file, mimeType: 'application/pdf', sizeBytes: bytes.length }],
      consentSource: 'job_portal',
    });
  expect(created.status).toBe(201);
  const target = created.body.targets[0];
  // Like the browser: only Content-Type is set; fetch sets Content-Length from the body; no cookie.
  const put = await fetch(target.url, {
    method: 'PUT',
    body: new Uint8Array(bytes),
    headers: { Origin: FRONTEND_ORIGIN, 'Content-Type': target.headers['Content-Type'] },
  });
  expect(put.status).toBe(200);
  const done = await request(b.server)
    .post(`/api/v1/cv-uploads/${created.body.uploadId}/complete`)
    .set({ ...viaWorker, ...cookie });
  return { t, done };
}

async function poll(itemId: string) {
  for (let i = 0; i < 200; i++) {
    const r = await request(b.server)
      .get(`/api/v1/parse-items/${itemId}`)
      .set({ ...viaWorker, ...cookie });
    if (r.body.status !== 'PROCESSING') return r;
    await new Promise((res) => setTimeout(res, 100));
  }
  throw new Error('still PROCESSING');
}

it('a text-layer CV ends PARSED with its draft; the same file again is DUPLICATE_FILE', async () => {
  const { t, done } = await upload('cv-0002');
  expect(done.status).toBe(202);
  const r = await poll(done.body.parseItemId);
  expect(contract.validateResponse('getParseItem', 200, r.body).errors).toEqual([]);
  expect(r.body).toMatchObject({
    status: 'PARSED',
    draft: { fullName: t.name },
    totalPages: t.pages,
    pagesRead: t.pages,
  });
  const again = await upload('cv-0002');
  expect([again.done.status, again.done.body.outcome, again.done.body.parseItemId]).toEqual([
    200,
    'DUPLICATE_FILE',
    done.body.parseItemId,
  ]);
}, 60_000);

it('a CV without any contact ends FAILED / CONTACT_MISSING, listed in the failed list', async () => {
  const { done } = await upload('cv-defect-no-contact');
  const r = await poll(done.body.parseItemId);
  expect(r.body).toMatchObject({
    status: 'FAILED',
    reasons: [{ code: 'CONTACT_MISSING' }],
    draft: null,
  });
  const failed = await request(b.server)
    .get('/api/v1/parse-items?status=FAILED')
    .set({ ...viaWorker, ...cookie });
  expect(failed.body.items.map((i: { id: string }) => i.id)).toContain(done.body.parseItemId);
}, 60_000);
