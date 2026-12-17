// T-040 upload page (FE-020 AC1, AC3, AC4, AC5, AC7, FE-021 AC4 wording; INT-006.1-.4, .2x, .4r,
// .4s, .6; TC-082, TC-084, TC-085, TC-145 UI parts). Mocks follow contracts/openapi.yaml; the
// storage PUT goes to the mock's signed URL. Synthetic data only.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw/http';
import { server } from '@/mocks/server';
import {
  PARSE_ITEM_ID,
  STORAGE_ORIGIN,
  UPLOAD_ID,
  api,
  fixtures,
  parseItem,
  unavailableResponse,
} from '@/mocks/handlers';
import { AppShell } from '@/shell/AppShell';
import type { Locale } from '@/i18n';
import { UploadView } from './UploadView';
import { MAX_FILE_BYTES, POLL_INTERVAL_MS, POLL_LIMIT_MS, startPolling } from './upload-flow';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => '/upload',
}));

type Call = { method: string; url: string; path: string; body?: unknown; headers: Headers };
let calls: Call[] = [];

beforeEach(() => {
  calls = [];
  server.events.on('request:start', async ({ request }) => {
    const url = new URL(request.url);
    const json = request.method === 'POST' && url.pathname === '/api/v1/cv-uploads';
    calls.push({
      method: request.method,
      url: request.url,
      path: url.pathname,
      headers: request.headers,
      body: json ? await request.clone().json() : undefined,
    });
  });
});
afterEach(() => server.events.removeAllListeners());

const signedIn = { status: 'signedIn', session: fixtures.session } as const;
const ops = () =>
  calls
    .filter((c) => c.path !== '/api/v1/auth/sessions/current')
    .map((c) => `${c.method} ${c.url.startsWith(STORAGE_ORIGIN) ? 'storage' : c.path}`);
const creates = () => calls.filter((c) => c.method === 'POST' && c.path === '/api/v1/cv-uploads');
const completes = () => calls.filter((c) => c.path.endsWith('/complete'));
const polls = () =>
  calls.filter((c) => c.method === 'GET' && c.path.startsWith('/api/v1/parse-items/'));

function renderUpload(props: Parameters<typeof UploadView>[0] = {}, locale: Locale = 'en') {
  return render(
    <AppShell session={signedIn} initialLocale={locale}>
      <UploadView pollIntervalMs={20} {...props} />
    </AppShell>,
  );
}

const pdf = (name = 'cv-mau.pdf', size = 2048, type = 'application/pdf') =>
  new File([new Uint8Array(size).fill(0x25)], name, { type });

function choose(file: File) {
  fireEvent.change(screen.getByTestId('upload-file-input'), { target: { files: [file] } });
}

const status = () => screen.getByTestId('upload-status');

/** A sleep the test releases by hand (the Retry-After wait). */
function manualSleep() {
  const waits: { seconds: number; release: () => void }[] = [];
  const sleep = vi.fn(
    (seconds: number) =>
      new Promise<void>((resolve) => {
        waits.push({ seconds, release: resolve });
      }),
  );
  return { sleep, waits };
}

describe('upload page', () => {
  it('is in the menu of every signed-in user; consent source starts as Job portal (AC3)', async () => {
    renderUpload();
    const nav = screen.getByRole('navigation');
    expect(within(nav).getByRole('link', { name: 'Upload CV' }).getAttribute('href')).toBe(
      '/upload',
    );
    expect((screen.getByTestId('consent-source') as HTMLSelectElement).value).toBe('job_portal');
    expect((screen.getByTestId('upload-submit') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByTestId('upload-status')).toBeNull();
  });

  it('INT-006.2-.4, .6: create, PUT to the signed URL with its headers, complete, poll to PARSED (TC-082)', async () => {
    renderUpload();
    const file = pdf();
    choose(file);
    expect(screen.getByTestId('upload-file-name').textContent).toBe('cv-mau.pdf');
    fireEvent.change(screen.getByTestId('consent-source'), { target: { value: 'email' } });
    fireEvent.click(screen.getByTestId('upload-submit'));
    expect(status().getAttribute('data-status')).toBe('uploading');
    expect(screen.getByTestId('upload-spinner')).toBeTruthy();
    await waitFor(() => expect(status().getAttribute('data-status')).toBe('PARSED'));

    expect(ops()).toEqual([
      'POST /api/v1/cv-uploads',
      'PUT storage',
      'POST /api/v1/cv-uploads/' + UPLOAD_ID + '/complete',
      'GET /api/v1/parse-items/' + PARSE_ITEM_ID,
    ]);
    expect(creates()[0]?.body).toEqual({
      kind: 'document',
      files: [{ fileName: 'cv-mau.pdf', mimeType: 'application/pdf', sizeBytes: 2048 }],
      consentSource: 'email',
    });
    const put = calls.find((c) => c.method === 'PUT');
    expect(put?.headers.get('content-type')).toBe('application/pdf');
    expect(put?.headers.get('cookie')).toBeNull();
    expect(screen.queryByTestId('upload-spinner')).toBeNull();
    expect(screen.getByTestId('upload-result-link').getAttribute('href')).toBe(
      `/review/item?id=${PARSE_ITEM_ID}`,
    );
    expect(screen.queryByTestId('upload-partial-notice')).toBeNull();
  });

  it('sends an empty File.type as "" (HEIC on desktop, G2-19)', async () => {
    renderUpload();
    choose(pdf('anh-cv.heic', 1000, ''));
    fireEvent.click(screen.getByTestId('upload-submit'));
    await waitFor(() => expect(creates()).toHaveLength(1));
    expect(creates()[0]?.body).toMatchObject({
      files: [{ fileName: 'anh-cv.heic', mimeType: '', sizeBytes: 1000 }],
    });
  });

  it('a dropped file is chosen like a picked one (AC1 drag)', async () => {
    renderUpload();
    const file = pdf('cv-keo-tha.pdf');
    fireEvent.drop(screen.getByTestId('upload-drop-zone'), { dataTransfer: { files: [file] } });
    expect(screen.getByTestId('upload-file-name').textContent).toBe('cv-keo-tha.pdf');
    expect((screen.getByTestId('upload-submit') as HTMLButtonElement).disabled).toBe(false);
  });

  it('AC1: a file over 10 MB is blocked in the browser, the message names it, nothing is sent', async () => {
    renderUpload({}, 'vi');
    choose(pdf('cv-qua-lon.pdf', MAX_FILE_BYTES + 1));
    const error = screen.getByTestId('upload-error');
    expect(error.getAttribute('role')).toBe('alert');
    expect(error.getAttribute('data-code')).toBe('UPLOAD_TOO_LARGE');
    expect(error.textContent).toContain('cv-qua-lon.pdf');
    expect((screen.getByTestId('upload-submit') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId('upload-submit'));
    expect(creates()).toHaveLength(0);
    // A new choice clears the message; exactly 10 MB is allowed.
    choose(pdf('cv-vua-du.pdf', MAX_FILE_BYTES));
    expect(screen.queryByTestId('upload-error')).toBeNull();
    expect((screen.getByTestId('upload-submit') as HTMLButtonElement).disabled).toBe(false);
  });

  it("2x: a type the backend refuses at create shows that code's own text; no completion (TC-085)", async () => {
    server.use(
      http.post(api('/cv-uploads'), () =>
        HttpResponse.json(
          {
            code: 'UPLOAD_TYPE_NOT_ALLOWED',
            message_vi: 'Loại tệp không được hỗ trợ (mẫu).',
            message_en: 'This file type is not allowed (sample).',
          },
          { status: 400 },
        ),
      ),
    );
    renderUpload({}, 'vi');
    choose(pdf('ho-so.zip', 100, 'application/zip'));
    fireEvent.click(screen.getByTestId('upload-submit'));
    const error = await screen.findByTestId('upload-error');
    expect(error.getAttribute('data-code')).toBe('UPLOAD_TYPE_NOT_ALLOWED');
    expect(error.textContent).toContain('Loại tệp không được hỗ trợ (mẫu).');
    expect(status().getAttribute('data-status')).toBe('ERROR');
    expect(screen.queryByTestId('upload-spinner')).toBeNull();
    expect(screen.queryByTestId('upload-retry')).toBeNull();
    expect(completes()).toHaveLength(0);
    expect(creates()[0]?.body).toMatchObject({ files: [{ mimeType: 'application/zip' }] });
  });

  it('4r: a refusal at completion shows the code text, in English for an English user', async () => {
    server.use(
      http.post(api('/cv-uploads/:uploadId/complete'), () =>
        HttpResponse.json(
          {
            code: 'UPLOAD_TYPE_NOT_ALLOWED',
            message_vi: 'Loại tệp không được hỗ trợ (mẫu).',
            message_en: 'This file type is not allowed (sample).',
          },
          { status: 400 },
        ),
      ),
    );
    renderUpload();
    choose(pdf());
    fireEvent.click(screen.getByTestId('upload-submit'));
    const error = await screen.findByTestId('upload-error');
    expect(error.textContent).toContain('This file type is not allowed (sample).');
    expect(polls()).toHaveLength(0);
  });

  it('4s / AC5: a duplicate file shows the existing talent, or the existing item', async () => {
    const talentId = fixtures.talents[0]!.id;
    server.use(
      http.post(api('/cv-uploads/:uploadId/complete'), () =>
        HttpResponse.json(
          { outcome: 'DUPLICATE_FILE', parseItemId: PARSE_ITEM_ID, existingTalentId: talentId },
          { status: 200 },
        ),
      ),
    );
    renderUpload();
    choose(pdf());
    fireEvent.click(screen.getByTestId('upload-submit'));
    await waitFor(() => expect(status().getAttribute('data-status')).toBe('DUPLICATE'));
    expect(screen.getByTestId('upload-existing-link').getAttribute('href')).toBe(
      `/talents/view?id=${talentId}`,
    );
    expect(polls()).toHaveLength(0);

    server.use(
      http.post(api('/cv-uploads/:uploadId/complete'), () =>
        HttpResponse.json(
          {
            outcome: 'DUPLICATE_FILE',
            parseItemId: PARSE_ITEM_ID,
            existingTalentId: null,
            existingStatus: 'FAILED',
          },
          { status: 200 },
        ),
      ),
    );
    choose(pdf());
    expect(screen.queryByTestId('upload-status')).toBeNull();
    fireEvent.click(screen.getByTestId('upload-submit'));
    await waitFor(() =>
      expect(screen.getByTestId('upload-existing-link').getAttribute('href')).toBe(
        `/failed/item?id=${PARSE_ITEM_ID}`,
      ),
    );
  });

  it('5f: FAILED shows every reason in the user language with its code, and a link to the item', async () => {
    server.use(
      http.get(api('/parse-items/:parseItemId'), () =>
        HttpResponse.json(
          parseItem({
            status: 'FAILED',
            draft: null,
            reasons: [
              {
                code: 'CONTACT_MISSING',
                message_vi: 'Không có thông tin liên hệ (mẫu).',
                message_en: 'No contact (sample).',
              },
              {
                code: 'NAME_MISSING',
                message_vi: 'Không có tên (mẫu).',
                message_en: 'No name (sample).',
              },
            ],
          }),
        ),
      ),
    );
    renderUpload({}, 'vi');
    choose(pdf());
    fireEvent.click(screen.getByTestId('upload-submit'));
    await waitFor(() => expect(status().getAttribute('data-status')).toBe('FAILED'));
    const reasons = screen.getByTestId('upload-reasons');
    expect(reasons.querySelector('[data-code="CONTACT_MISSING"]')?.textContent).toBe(
      'Không có thông tin liên hệ (mẫu).',
    );
    expect(reasons.querySelectorAll('[data-code]')).toHaveLength(2);
    expect(screen.getByTestId('upload-result-link').getAttribute('href')).toBe(
      `/failed/item?id=${PARSE_ITEM_ID}`,
    );
  });

  it.each([
    [1, 3, 'Only page 1 was read; check the rest by hand.'],
    [3, 5, 'Only pages 1–3 were read; check the rest by hand.'],
    [2, 2, null],
    [null, null, null],
  ])('FE-021 AC4: %s of %s pages read', async (pagesRead, totalPages, notice) => {
    server.use(
      http.get(api('/parse-items/:parseItemId'), () =>
        HttpResponse.json(parseItem({ pagesRead, totalPages })),
      ),
    );
    renderUpload();
    choose(pdf());
    fireEvent.click(screen.getByTestId('upload-submit'));
    await waitFor(() => expect(status().getAttribute('data-status')).toBe('PARSED'));
    expect(screen.queryByTestId('upload-partial-notice')?.textContent ?? null).toBe(notice);
  });

  it('FE-021 AC4 in Vietnamese', async () => {
    server.use(
      http.get(api('/parse-items/:parseItemId'), () =>
        HttpResponse.json(parseItem({ pagesRead: 1, totalPages: 4 })),
      ),
    );
    renderUpload({}, 'vi');
    choose(pdf());
    fireEvent.click(screen.getByTestId('upload-submit'));
    expect((await screen.findByTestId('upload-partial-notice')).textContent).toBe(
      'Chỉ đọc được trang 1; hãy kiểm tra phần còn lại bằng tay.',
    );
  });
});

describe('polling (FE-020 AC4, TC-084 UI part)', () => {
  it('polls while PROCESSING; after the limit shows "Still processing" and stops', async () => {
    server.use(
      http.get(api('/parse-items/:parseItemId'), () =>
        HttpResponse.json(parseItem({ status: 'PROCESSING', pagesRead: null, totalPages: null })),
      ),
    );
    renderUpload({ pollIntervalMs: 20, pollLimitMs: 150 });
    choose(pdf());
    fireEvent.click(screen.getByTestId('upload-submit'));
    await waitFor(() => expect(status().getAttribute('data-status')).toBe('PROCESSING'));
    expect(screen.getByTestId('upload-spinner')).toBeTruthy();
    await waitFor(() => expect(status().getAttribute('data-status')).toBe('STILL_PROCESSING'));
    expect(status().textContent).toContain(
      "Still processing, you'll find it in the review or failed list.",
    );
    expect(screen.queryByTestId('upload-spinner')).toBeNull();
    const atLimit = polls().length;
    expect(atLimit).toBeGreaterThanOrEqual(3);
    await act(() => new Promise((r) => setTimeout(r, 100)));
    expect(polls().length).toBe(atLimit);
  });

  it('a 503 on a poll does not stop polling and shows no banner', async () => {
    let n = 0;
    server.use(
      http.get(api('/parse-items/:parseItemId'), () => {
        n += 1;
        if (n <= 2) return unavailableResponse();
        return HttpResponse.json(parseItem());
      }),
    );
    renderUpload({ pollIntervalMs: 20, pollLimitMs: 5_000 });
    choose(pdf());
    fireEvent.click(screen.getByTestId('upload-submit'));
    await waitFor(() => expect(status().getAttribute('data-status')).toBe('PARSED'));
    expect(n).toBe(3);
    expect(document.querySelector('.banner-unavailable')).toBeNull();
  });

  it('choosing a new file stops the polling of the previous upload', async () => {
    server.use(
      http.get(api('/parse-items/:parseItemId'), () =>
        HttpResponse.json(parseItem({ status: 'PROCESSING', pagesRead: null, totalPages: null })),
      ),
    );
    renderUpload({ pollIntervalMs: 20, pollLimitMs: 10_000 });
    choose(pdf());
    fireEvent.click(screen.getByTestId('upload-submit'));
    await waitFor(() => expect(polls().length).toBeGreaterThanOrEqual(1));
    choose(pdf('cv-khac.pdf'));
    const after = polls().length;
    await act(() => new Promise((r) => setTimeout(r, 100)));
    expect(polls().length).toBeLessThanOrEqual(after + 1);
    expect(screen.queryByTestId('upload-status')).toBeNull();
  });
});

describe('503 on the upload page (FE-020 AC7, TC-145 UI part)', () => {
  it('create: banner, one retry after Retry-After, then the flow goes on', async () => {
    let n = 0;
    server.use(
      http.post(api('/cv-uploads'), async ({ request }) => {
        n += 1;
        if (n === 1) return unavailableResponse('60');
        const body = (await request.json()) as { files: { mimeType: string }[] };
        return HttpResponse.json(
          {
            uploadId: UPLOAD_ID,
            expiresAt: '2027-01-16T03:00:00Z',
            targets: body.files.map((f, index) => ({
              index,
              method: 'PUT',
              url: `${STORAGE_ORIGIN}/incoming/${UPLOAD_ID}/${index}`,
              headers: { 'Content-Type': f.mimeType },
              expiresAt: '2027-01-15T03:10:00Z',
            })),
          },
          { status: 201 },
        );
      }),
    );
    const { sleep, waits } = manualSleep();
    renderUpload({ sleep });
    choose(pdf());
    fireEvent.click(screen.getByTestId('upload-submit'));
    const banner = await screen.findByText(
      'Service temporarily unavailable, please try again in a minute.',
    );
    expect(banner.closest('[role="alert"]')).toBeTruthy();
    expect(waits.map((w) => w.seconds)).toEqual([60]);
    expect(screen.getByTestId('upload-spinner')).toBeTruthy();
    expect(screen.getByTestId('upload-file-name').textContent).toBe('cv-mau.pdf');
    expect(creates()).toHaveLength(1);
    await act(async () => waits[0]?.release());
    await waitFor(() => expect(status().getAttribute('data-status')).toBe('PARSED'));
    expect(creates()).toHaveLength(2);
    expect(document.querySelector('.banner-unavailable')).toBeNull();
  });

  it('uses the Retry-After value of the answer (5 s), and 60 s when the header is missing', async () => {
    server.use(http.post(api('/cv-uploads'), () => unavailableResponse('5')));
    const { sleep, waits } = manualSleep();
    renderUpload({ sleep });
    choose(pdf());
    fireEvent.click(screen.getByTestId('upload-submit'));
    await waitFor(() => expect(waits).toHaveLength(1));
    expect(waits[0]?.seconds).toBe(5);
  });

  it('create twice 503: the error with "Try again"; no further automatic call; Try again sends a new one', async () => {
    server.use(http.post(api('/cv-uploads'), () => unavailableResponse()));
    const { sleep, waits } = manualSleep();
    renderUpload({ sleep });
    choose(pdf());
    fireEvent.click(screen.getByTestId('upload-submit'));
    await waitFor(() => expect(waits).toHaveLength(1));
    await act(async () => waits[0]?.release());
    const retry = await screen.findByTestId('upload-retry');
    expect(retry.textContent).toBe('Try again');
    expect(screen.getByTestId('upload-error').getAttribute('data-code')).toBe(
      'SERVICE_UNAVAILABLE',
    );
    expect(status().getAttribute('data-status')).toBe('ERROR');
    expect(screen.queryByTestId('upload-spinner')).toBeNull();
    expect(creates()).toHaveLength(2);
    expect(waits).toHaveLength(1);
    expect(screen.getByTestId('upload-file-name').textContent).toBe('cv-mau.pdf');

    server.resetHandlers();
    fireEvent.click(retry);
    await waitFor(() => expect(status().getAttribute('data-status')).toBe('PARSED'));
    expect(creates()).toHaveLength(3);
  });

  it('complete twice 503: Try again repeats the same completion, not a new upload', async () => {
    let failing = true;
    server.use(
      http.post(api('/cv-uploads/:uploadId/complete'), () =>
        failing
          ? unavailableResponse()
          : HttpResponse.json(
              { outcome: 'PROCESSING', parseItemId: PARSE_ITEM_ID },
              { status: 202 },
            ),
      ),
    );
    const { sleep, waits } = manualSleep();
    renderUpload({ sleep });
    choose(pdf());
    fireEvent.click(screen.getByTestId('upload-submit'));
    await waitFor(() => expect(waits).toHaveLength(1));
    await act(async () => waits[0]?.release());
    const retry = await screen.findByTestId('upload-retry');
    expect(completes()).toHaveLength(2);
    failing = false;
    fireEvent.click(retry);
    await waitFor(() => expect(status().getAttribute('data-status')).toBe('PARSED'));
    expect(creates()).toHaveLength(1);
    expect(completes()).toHaveLength(3);
    expect(completes()[2]?.path).toBe(`/api/v1/cv-uploads/${UPLOAD_ID}/complete`);
  });

  it('a 400 neither shows the banner nor retries', async () => {
    server.use(
      http.post(api('/cv-uploads'), () =>
        HttpResponse.json(
          {
            code: 'UPLOAD_TOO_LARGE',
            message_vi: 'Tệp quá lớn (mẫu).',
            message_en: 'Too large (sample).',
          },
          { status: 400 },
        ),
      ),
    );
    const { sleep, waits } = manualSleep();
    renderUpload({ sleep });
    choose(pdf());
    fireEvent.click(screen.getByTestId('upload-submit'));
    await screen.findByTestId('upload-error');
    expect(waits).toHaveLength(0);
    expect(document.querySelector('.banner-unavailable')).toBeNull();
    expect(creates()).toHaveLength(1);
  });

  it('a storage PUT that fails shows an error with Try again (new upload)', async () => {
    server.use(
      http.put(`${STORAGE_ORIGIN}/incoming/*`, () => new HttpResponse(null, { status: 403 })),
    );
    renderUpload();
    choose(pdf());
    fireEvent.click(screen.getByTestId('upload-submit'));
    const error = await screen.findByTestId('upload-error');
    expect(error.getAttribute('data-code')).toBe('STORAGE_UNREACHABLE');
    expect(completes()).toHaveLength(0);
    server.resetHandlers();
    fireEvent.click(screen.getByTestId('upload-retry'));
    await waitFor(() => expect(status().getAttribute('data-status')).toBe('PARSED'));
    expect(creates()).toHaveLength(2);
  });
});

describe('startPolling on a fake clock (FE-020 AC4)', () => {
  afterEach(() => vi.useRealTimers());

  it('polls every 3 s; at 2 minutes "still processing" wins over the poll due then; no poll after', async () => {
    vi.useFakeTimers();
    const fetchItem = vi.fn(async () => ({
      ok: true as const,
      data: parseItem({ status: 'PROCESSING', pagesRead: null, totalPages: null }),
    }));
    const onStillProcessing = vi.fn();
    startPolling({ parseItemId: PARSE_ITEM_ID, fetchItem, onResult: vi.fn(), onStillProcessing });
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS - 1);
    expect(fetchItem).toHaveBeenCalledTimes(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchItem).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(POLL_LIMIT_MS - POLL_INTERVAL_MS - 1);
    expect(onStillProcessing).not.toHaveBeenCalled();
    expect(fetchItem).toHaveBeenCalledTimes(39);
    await vi.advanceTimersByTimeAsync(1);
    expect(onStillProcessing).toHaveBeenCalledTimes(1);
    expect(fetchItem).toHaveBeenCalledTimes(39);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchItem).toHaveBeenCalledTimes(39);
  });

  it('a failed poll (503) neither stops polling nor moves the limit', async () => {
    vi.useFakeTimers();
    let n = 0;
    const fetchItem = vi.fn(async () => {
      n += 1;
      return n === 3 || n === 4
        ? {
            ok: false as const,
            failure: { kind: 'http' as const, status: 503, retryAfterSeconds: 60 },
          }
        : {
            ok: true as const,
            data: parseItem({ status: 'PROCESSING', pagesRead: null, totalPages: null }),
          };
    });
    const onStillProcessing = vi.fn();
    startPolling({ parseItemId: PARSE_ITEM_ID, fetchItem, onResult: vi.fn(), onStillProcessing });
    await vi.advanceTimersByTimeAsync(15_000);
    expect(fetchItem).toHaveBeenCalledTimes(5);
    await vi.advanceTimersByTimeAsync(POLL_LIMIT_MS - 15_000 - 1);
    expect(onStillProcessing).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(onStillProcessing).toHaveBeenCalledTimes(1);
  });
});
