// TC-072 / TC-073 / TC-051 (T-056): hostile uploads through the whole chain (Worker -> API ->
// storage -> queue -> parser). Unit and integration proofs of the single guards already exist and
// are not repeated: apps/backend convert-extract.int-spec.ts (TC-072: macro marker never written,
// zip limits, page cap, pixel caps), combine.int-spec.ts (TC-073 API path: pixel cap before
// decoding), uploads.int-spec.ts (TC-051) and M1.3 upload.spec.ts (TC-085: ZIP and fake PDF in the
// UI). Here: the same files end in a clean verdict end to end while the API keeps answering.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { APIRequestContext, APIResponse } from '@playwright/test';
import pg from 'pg';
import { zipFile, uniquePdf } from '@tahub/synthdata';
import { API, write } from '../../src/api.ts';
import { attemptId } from '../../src/attempt.ts';
import { LOCAL_STACK, STORAGE_DIR, databaseUrl } from '../../src/env.ts';
import { expect, test } from '../../src/fixtures.ts';
import { MB10, committed, generatedEdge } from '../../src/uploads.ts';

const PDF = 'application/pdf';
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

interface Target {
  url: string;
  headers: Record<string, string>;
}
interface Created {
  uploadId: string;
  targets: Target[];
}
interface Completed {
  parseItemId: string;
  cvFileId: string;
  outcome: string;
}
interface FileIn {
  name: string;
  mimeType: string;
  buffer: Buffer;
}

const create = (
  req: APIRequestContext,
  files: { fileName: string; mimeType: string; sizeBytes: number }[],
  kind = 'document',
): Promise<APIResponse> =>
  write(req, 'post', '/cv-uploads', { kind, files, consentSource: 'job_portal' });

const putHeaders = (t: Target): Record<string, string> =>
  Object.fromEntries(
    Object.entries(t.headers).filter(([k]) => k.toLowerCase() !== 'content-length'),
  );

/** create + PUT, then completeCvUpload; returns its answer. */
async function upload(
  req: APIRequestContext,
  files: FileIn[],
  kind = 'document',
): Promise<{ created: Created; done: APIResponse }> {
  const res = await create(
    req,
    files.map((f) => ({ fileName: f.name, mimeType: f.mimeType, sizeBytes: f.buffer.length })),
    kind,
  );
  expect(res.status(), `createCvUpload ${files[0]?.name}`).toBe(201);
  const created = (await res.json()) as Created;
  for (const [i, t] of created.targets.entries()) {
    const put = await req.put(t.url, { headers: putHeaders(t), data: files[i]!.buffer });
    expect(put.status(), 'storage PUT').toBeLessThan(300);
  }
  const done = await write(req, 'post', `/cv-uploads/${created.uploadId}/complete`);
  return { created, done };
}

interface Item {
  status: 'PROCESSING' | 'PARSED' | 'FAILED';
  reasons: { code: string }[];
}

async function verdict(req: APIRequestContext, file: FileIn): Promise<Item> {
  const { done } = await upload(req, [file]);
  expect([200, 202], `${file.name}: ${done.status()}`).toContain(done.status());
  const { parseItemId } = (await done.json()) as Completed;
  let item: Item | undefined;
  await expect
    .poll(
      async () => {
        const res = await req.get(`${API}/parse-items/${parseItemId}`);
        item = (await res.json()) as Item;
        return item.status;
      },
      { timeout: 120_000, intervals: [500, 1_000, 2_000], message: file.name },
    )
    .not.toBe('PROCESSING');
  return item as Item;
}

const health = async (req: APIRequestContext): Promise<void> => {
  expect((await req.get(`${API}/health`)).status(), 'getHealth').toBe(200);
  const res = await write(req, 'post', '/talents/search', { pageSize: 5 });
  expect(res.status(), 'listTalents').toBe(200);
};

const partsOf = (uploadId: string): string[] => {
  const dir = join(STORAGE_DIR, 'tahub-local-cv', 'incoming', uploadId);
  return existsSync(dir) ? readdirSync(dir) : [];
};

async function query<T extends pg.QueryResultRow>(sql: string, params: unknown[]): Promise<T[]> {
  const db = new pg.Client({ connectionString: databaseUrl() });
  await db.connect();
  try {
    return (await db.query<T>(sql, params)).rows;
  } finally {
    await db.end();
  }
}

test.describe('TC-073 upload abuse', { tag: ['@security', '@M1.6'] }, () => {
  test.describe.configure({ timeout: 300_000 });

  test('TC-051 type spoofing: the bytes decide, not the name or the declared type', async ({
    page,
    signIn,
    newUser,
  }, testInfo) => {
    const user = await newUser('sec-spoof');
    await signIn(user.email);
    const tag = `${testInfo.project.name}-${attemptId()}`;
    const cases: [string, FileIn, string][] = [
      [
        'ZIP named and declared as DOCX',
        { name: 'cv.docx', mimeType: DOCX, buffer: zipFile(tag) },
        'document',
      ],
      [
        'HTML declared as PDF',
        { name: 'cv.pdf', mimeType: PDF, buffer: Buffer.from(`<html><script>1</script>${tag}`) },
        'document',
      ],
      [
        'PDF declared as a JPEG photo',
        { name: 'p.jpg', mimeType: 'image/jpeg', buffer: uniquePdf(committed('cv-0000.pdf'), tag) },
        'photos',
      ],
    ];
    for (const [what, file, kind] of cases) {
      const { created, done } = await upload(page.request, [file], kind);
      expect(done.status(), what).toBe(400);
      expect(((await done.json()) as { code: string }).code, what).toBe('UPLOAD_TYPE_NOT_ALLOWED');
      if (LOCAL_STACK) expect(partsOf(created.uploadId), `${what}: parts deleted`).toEqual([]);
    }
  });

  test('TC-073 oversize: refused when declared, and storage refuses more bytes than declared', async ({
    page,
    signIn,
    newUser,
  }) => {
    const user = await newUser('sec-oversize');
    await signIn(user.email);
    const big = await create(page.request, [
      { fileName: 'to.pdf', mimeType: PDF, sizeBytes: MB10 + 1 },
    ]);
    expect(big.status()).toBe(400);
    expect(((await big.json()) as { code: string }).code).toBe('UPLOAD_TOO_LARGE');

    const small = await create(page.request, [
      { fileName: 'n.pdf', mimeType: PDF, sizeBytes: 100 },
    ]);
    const { targets, uploadId } = (await small.json()) as Created;
    const t = targets[0] as Target;
    const put = await page.request.put(t.url, {
      headers: putHeaders(t),
      data: Buffer.alloc(5 * 1024 * 1024, 0x20),
    });
    expect(put.status(), 'a 5 MiB body on a 100-byte URL').toBe(403);
    const done = await write(page.request, 'post', `/cv-uploads/${uploadId}/complete`);
    expect(((await done.json()) as { code: string }).code).toBe('UPLOAD_INCOMPLETE');
  });

  test('TC-073 a hostile file name never reaches a storage key', async ({
    page,
    signIn,
    newUser,
  }, testInfo) => {
    test.skip(!LOCAL_STACK, 'reads the local database and storage');
    const user = await newUser('sec-name');
    await signIn(user.email);
    for (const name of ['../../../../etc/passwd.pdf', '..\\..\\evil‮fdp.pdf', 'a\u0007\n.pdf']) {
      const { done } = await upload(page.request, [
        {
          name,
          mimeType: PDF,
          buffer: uniquePdf(
            committed('cv-0000.pdf'),
            `${name.length}-${testInfo.project.name}-${attemptId()}`,
          ),
        },
      ]);
      expect(done.status(), JSON.stringify(name)).toBeLessThan(500);
      if (done.status() !== 202) continue;
      const { cvFileId } = (await done.json()) as Completed;
      const [row] = await query<{ storage_key: string }>(
        'SELECT storage_key FROM cv_files WHERE id = $1',
        [cvFileId],
      );
      expect(row?.storage_key).toMatch(/^cv\/[0-9a-f]{64}\.pdf$/);
    }
  });

  test('TC-072 TC-073 bombs, a macro, a polyglot and a 5,000-page file end in a clean verdict; the API stays up', async ({
    page,
    signIn,
    newUser,
  }) => {
    const user = await newUser('sec-bombs');
    await signIn(user.email);
    const edge = async (name: string, mimeType: string): Promise<FileIn> => ({
      name,
      mimeType,
      buffer: await generatedEdge(name),
    });
    const refused: [string, string, string][] = [
      ['docx-bomb-50MiB-plus1.docx', DOCX, 'FILE_UNREADABLE'],
      ['docx-size-50MiB-plus1-lowratio.docx', DOCX, 'FILE_UNREADABLE'],
      ['docx-high-ratio.docx', DOCX, 'FILE_UNREADABLE'],
      ['docx-entries-2001.docx', DOCX, 'FILE_UNREADABLE'],
      ['pages-5000.pdf', PDF, 'FILE_TOO_LONG'],
      ['encrypted-password.pdf', PDF, 'FILE_UNREADABLE'],
    ];
    for (const [name, mime, reason] of refused) {
      const item = await verdict(page.request, await edge(name, mime));
      expect.soft(item.status, name).toBe('FAILED');
      expect
        .soft(
          item.reasons.map((r) => r.code),
          name,
        )
        .toContain(reason);
      await health(page.request);
    }
    for (const [name, mime] of [
      ['macro-canary.docx', DOCX],
      ['polyglot-pdf-zip.pdf', PDF],
    ] as const) {
      const item = await verdict(page.request, await edge(name, mime));
      expect.soft(['PARSED', 'FAILED'], name).toContain(item.status);
      expect
        .soft(
          item.reasons.map((r) => r.code),
          `${name}: not a crash`,
        )
        .not.toContain('PARSER_ERROR');
    }
    await health(page.request);
  });

  test('TC-073 a pixel bomb through the photos path: 400 IMAGE_TOO_LARGE, parts deleted, the API keeps answering', async ({
    page,
    signIn,
    newUser,
  }) => {
    const user = await newUser('sec-pixel');
    await signIn(user.email);
    for (const name of ['pixel-bomb-60000x60000.png', 'image-40MP-plus1.png']) {
      const buffer = await generatedEdge(name);
      let settled = false;
      const attack = upload(
        page.request,
        [{ name, mimeType: 'image/png', buffer }],
        'photos',
      ).finally(() => (settled = true));
      let probes = 0;
      do {
        const started = Date.now();
        await health(page.request);
        expect(Date.now() - started, 'other requests stay fast').toBeLessThan(5_000);
        probes++;
        await new Promise((r) => setTimeout(r, 100));
      } while (!settled);
      const { created, done } = await attack;
      expect(done.status(), name).toBe(400);
      expect(((await done.json()) as { code: string }).code, name).toBe('IMAGE_TOO_LARGE');
      expect(probes).toBeGreaterThan(0);
      if (!LOCAL_STACK) continue;
      expect(partsOf(created.uploadId), `${name}: parts deleted`).toEqual([]);
      const rows = await query('SELECT 1 FROM parse_items WHERE upload_id = $1', [
        created.uploadId,
      ]);
      expect(rows, `${name}: no parse item`).toHaveLength(0);
    }
  });
});
