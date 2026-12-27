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

/** A valid one-page PDF with a JavaScript open action and an embedded file (TC-073). */
function activePdf(tag: string, embedded: string): Buffer {
  const words = `SYNTHETIC TEST DATA ${tag} ${'candidate profile experience education '.repeat(10)}`;
  const text = `BT /F1 9 Tf 20 800 Td 11 TL ${(words.match(/.{1,90}/g) ?? [])
    .map((l) => `(${l}) '`)
    .join(' ')} ET`;
  const stream = (dict: string, data: string): string =>
    `<<${dict}/Length ${data.length}>>\nstream\n${data}\nendstream`;
  const objects = [
    '<</Type/Catalog/Pages 2 0 R/OpenAction<</S/JavaScript/JS(app.alert\\(1\\))>>' +
      '/Names<</EmbeddedFiles<</Names[(note.txt) 4 0 R]>>>>>>',
    '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]' +
      '/Resources<</Font<</F1 6 0 R>>>>/Contents 7 0 R>>',
    '<</Type/Filespec/F(note.txt)/EF<</F 5 0 R>>>>',
    stream('/Type/EmbeddedFile', embedded),
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>',
    stream('', text),
  ];
  let pdf = '%PDF-1.7\n';
  const offsets = objects.map((body, i) => {
    const at = pdf.length;
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = pdf.length;
  const entries = offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  pdf +=
    `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${entries}` +
    `trailer\n<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}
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
    // The other way round: a real PDF under a .txt name is accepted by its content, as a PDF.
    const real = await upload(page.request, [
      { name: 'cv.txt', mimeType: PDF, buffer: uniquePdf(committed('cv-0000.pdf'), `txt ${tag}`) },
    ]);
    expect(real.done.status(), 'a real PDF named cv.txt').toBe(202);
    if (!LOCAL_STACK) return;
    const { cvFileId } = (await real.done.json()) as Completed;
    const [row] = await query<{ storage_key: string }>(
      'SELECT storage_key FROM cv_files WHERE id = $1',
      [cvFileId],
    );
    expect(row?.storage_key).toMatch(/\.pdf$/);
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

  test('TC-073 a PDF with JavaScript and an embedded file is only read for its page text', async ({
    page,
    signIn,
    newUser,
  }, testInfo) => {
    const user = await newUser('sec-active');
    await signIn(user.email);
    const tag = `${testInfo.project.name}-${attemptId()}`;
    const item = await verdict(page.request, {
      name: 'cv.pdf',
      mimeType: PDF,
      buffer: activePdf(tag, 'EMBEDDEDCANARY hidden@example.test'),
    });
    // The page text was read (not FILE_UNREADABLE) and the e-mail inside the attachment was not.
    expect(item.status).toBe('FAILED');
    expect(item.reasons.map((r) => r.code).sort()).toEqual(['CONTACT_MISSING', 'NAME_MISSING']);
    expect(JSON.stringify(item)).not.toMatch(/EMBEDDEDCANARY|hidden@example/);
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
