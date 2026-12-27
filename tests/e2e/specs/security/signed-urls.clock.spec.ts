// TC-108 / TC-049 (T-056): presigned upload and download URLs expire, are bound to one key and one
// method, and cannot be extended. Moves the backend clock (desktop-chrome-clock project only).
// Local storage stand-in: it verifies SigV4 like S3, but only staging proves R2 itself.
// The adapter-level cases are storage.int-spec.ts (TC-092/TC-108); here the URLs are the ones the
// API really issues.
import { uniquePdf } from '@tahub/synthdata';
import { API, ensureUser, signInWithLink, write } from '../../src/api.ts';
import { attemptId } from '../../src/attempt.ts';
import { APP_ORIGIN, IGNORE_TLS_ERRORS } from '../../src/env.ts';
import { expect, test } from '../../src/fixtures.ts';
import { committed } from '../../src/uploads.ts';
import { BOOTSTRAP_ADMIN, uniqueUser } from '../../src/users.ts';

/** P-09: a signed download link lives at most 5 minutes. */
const MAX_DOWNLOAD_TTL_S = 300;
/** ADR-0010: a signed upload link lives 10 minutes. */
const MAX_UPLOAD_TTL_S = 600;

const ttlOf = (url: string): number => Number(new URL(url).searchParams.get('X-Amz-Expires'));

const withParam = (url: string, name: string, value: string): string => {
  const u = new URL(url);
  u.searchParams.set(name, value);
  return u.toString();
};

test.describe('TC-108 signed URLs', { tag: ['@security', '@clock', '@M1.6'] }, () => {
  test.describe.configure({ timeout: 120_000 });

  test('TC-108 TC-049 upload and download links: scope, no extension, expiry', async ({
    page,
    signIn,
    mail,
    playwright,
    clock,
  }, testInfo) => {
    // An Admin session of this test's own: an earlier clock spec runs maintenance with the clock
    // ahead, which purges the worker's cached Admin session.
    const admin = await playwright.request.newContext({
      baseURL: APP_ORIGIN,
      ignoreHTTPSErrors: IGNORE_TLS_ERRORS,
    });
    await signInWithLink(admin, mail, BOOTSTRAP_ADMIN.email);
    const user = await ensureUser(admin, uniqueUser('sec-urls', testInfo.project.name));
    await admin.dispose();
    await signIn(user.email); // before the clock moves
    const file = uniquePdf(committed('cv-0000.pdf'), `urls-${attemptId()}`);
    const newUpload = async () => {
      const res = await write(page.request, 'post', '/cv-uploads', {
        kind: 'document',
        files: [{ fileName: 'u.pdf', mimeType: 'application/pdf', sizeBytes: file.length }],
        consentSource: 'job_portal',
      });
      expect(res.status()).toBe(201);
      return (await res.json()) as {
        uploadId: string;
        targets: { url: string; headers: Record<string, string> }[];
      };
    };
    const put = (url: string, type = 'application/pdf') =>
      page.request.put(url, { headers: { 'Content-Type': type }, data: file });

    const up = await newUpload();
    const late = await newUpload();
    const target = up.targets[0]!;
    expect(ttlOf(target.url)).toBeLessThanOrEqual(MAX_UPLOAD_TTL_S);
    const otherKey = target.url.replace(up.uploadId, late.uploadId);
    expect((await put(otherKey)).status(), 'PUT: another key').toBe(403);
    expect((await put(target.url, 'text/html')).status(), 'PUT: other type').toBe(403);
    expect((await page.request.get(target.url)).status(), 'PUT link used to read').toBe(403);
    expect((await put(withParam(target.url, 'X-Amz-Expires', '86400'))).status()).toBe(403);
    expect((await put(target.url)).status(), 'the URL as issued works').toBe(200);

    const done = await write(page.request, 'post', `/cv-uploads/${up.uploadId}/complete`);
    expect([200, 202]).toContain(done.status());
    const { cvFileId } = (await done.json()) as { cvFileId: string };
    const link = await page.request.get(`${API}/cv-files/${cvFileId}/link`);
    expect(link.status()).toBe(200);
    const { url } = (await link.json()) as { url: string };
    expect(ttlOf(url)).toBeGreaterThan(0);
    expect(ttlOf(url)).toBeLessThanOrEqual(MAX_DOWNLOAD_TTL_S);
    // Bearer link: it works without any cookie, which is why the lifetime matters.
    expect((await page.request.get(url)).status()).toBe(200);
    expect((await page.request.put(url, { data: file })).status(), 'GET link used to write').toBe(
      403,
    );
    const unsigned = new URL(url);
    unsigned.search = '';
    expect((await page.request.get(unsigned.toString())).status(), 'no signature').toBe(403);
    expect((await page.request.get(url.replace('/cv/', '/incoming/'))).status()).not.toBe(200);
    expect((await page.request.get(withParam(url, 'X-Amz-Expires', '86400'))).status()).toBe(403);

    await clock.advance((MAX_DOWNLOAD_TTL_S + 1) * 1000);
    expect((await page.request.get(url)).status(), 'download link after 5 minutes').toBe(403);
    await clock.advance((MAX_UPLOAD_TTL_S - MAX_DOWNLOAD_TTL_S) * 1000);
    expect((await put(late.targets[0]!.url)).status(), 'upload link after 10 minutes').toBe(403);
  });
});
