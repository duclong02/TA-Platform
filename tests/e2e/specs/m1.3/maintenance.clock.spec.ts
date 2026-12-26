// T-032 (written before T-034/T-041): INT-014.1 scheduled maintenance, at the API level against the
// running E2E stack (the step is SCHEDULER -> BE, external; it is proven by these TC titles, not by
// a browser flow step). Moves the backend clock (T-061), so it runs in desktop-chrome-clock only.
//   TC-131 (a): the internal maintenance route refuses a call without the scheduler identity, and
//               is not reachable through the app origin (the Worker forwards /api only).
//   TC-052 (c): an upload whose completeCvUpload never came is kept until 24 h, then swept;
//               completing it afterwards answers 400 UPLOAD_EXPIRED.
// Test hooks requested for the E2E stack (ENABLE_TEST_HOOKS=true only, never staging/production):
//   POST <worker origin>/__test/maintenance {scope}  -> the runMaintenance service, same summary body
//   the worker role reachable at E2E_WORKER_API_ORIGIN (default: the backend origin)
import { uniquePdf } from '@tahub/synthdata';
import { API, write } from '../../src/api.ts';
import { attemptId } from '../../src/attempt.ts';
import { APP_ORIGIN, BACKEND_ORIGIN } from '../../src/env.ts';
import { expect, test } from '../../src/fixtures.ts';
import { committed } from '../../src/uploads.ts';

const WORKER_ORIGIN = (process.env.E2E_WORKER_API_ORIGIN ?? BACKEND_ORIGIN).replace(/\/$/, '');
const HOUR = 3_600_000;

test.describe('INT-014 scheduled maintenance', { tag: ['@M1.3', '@INT-014', '@clock'] }, () => {
  test.describe.configure({ timeout: 120_000 });

  test('TC-131 runMaintenance refuses a call without the scheduler identity; not reachable through the app origin', async ({
    request,
  }) => {
    const direct = await request.post(`${WORKER_ORIGIN}/internal/maintenance`, {
      data: { scope: 'full' },
    });
    expect([401, 403], `direct call without a token answered ${direct.status()}`).toContain(
      direct.status(),
    );
    const viaApp = await request.post(`${APP_ORIGIN}/internal/maintenance`, {
      data: { scope: 'full' },
    });
    expect(viaApp.status(), 'the Worker does not forward /internal').toBeGreaterThanOrEqual(400);
    expect(await viaApp.text()).not.toContain('databasePartRan');
  });

  test('TC-052 an upload never completed is kept for 24 h, then swept; completing it is UPLOAD_EXPIRED', async ({
    page,
    signIn,
    newUser,
    clock,
  }) => {
    const user = await newUser('abandoned'); // before the clock moves (admin session)
    await signIn(user.email);
    const file = uniquePdf(committed('cv-0000.pdf'), `abandoned-${attemptId()}`);
    const created = await write(page.request, 'post', '/cv-uploads', {
      kind: 'document',
      files: [{ fileName: 'bo-do.pdf', mimeType: 'application/pdf', sizeBytes: file.length }],
      consentSource: 'job_portal',
    });
    expect(created.status(), 'createCvUpload').toBe(201);
    const up = (await created.json()) as {
      uploadId: string;
      targets: { url: string; headers: Record<string, string> }[];
    };
    const target = up.targets[0];
    if (!target) throw new Error('no upload target');
    const putHeaders = Object.fromEntries(
      Object.entries(target.headers).filter(([k]) => k.toLowerCase() !== 'content-length'),
    );
    const put = await page.request.put(target.url, { data: file, headers: putHeaders });
    expect(put.status(), 'storage PUT').toBeLessThan(300);

    const sweep = async (): Promise<{ incomingDeleted?: number }> => {
      const r = await page.request.post(`${WORKER_ORIGIN}/__test/maintenance`, {
        data: { scope: 'full' },
      });
      expect(r.status(), 'test hook POST /__test/maintenance').toBe(200);
      return (await r.json()) as { incomingDeleted?: number };
    };

    // 23 h 59 min: still kept.
    await clock.set(new Date());
    await clock.advance(23 * HOUR + 59 * 60_000);
    expect((await sweep()).incomingDeleted ?? 0).toBe(0);
    // 24 h 1 min: swept by the next run (hourly; gone within 25 h, D-03).
    await clock.advance(2 * 60_000);
    expect((await sweep()).incomingDeleted ?? 0).toBeGreaterThanOrEqual(1);
    expect((await sweep()).incomingDeleted ?? 0, 'idempotent').toBe(0);

    // The upload can no longer be completed. (The session is older than 12 h now: sign in again.)
    await signIn(user.email);
    const late = await page.request.post(`${API}/cv-uploads/${up.uploadId}/complete`, {
      headers: { Origin: APP_ORIGIN },
    });
    expect(late.status()).toBe(400);
    expect(((await late.json()) as { code: string }).code).toBe('UPLOAD_EXPIRED');
  });
});
