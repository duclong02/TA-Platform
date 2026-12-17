// T-040 "Take photos" (FE-020 AC2, AC6, BE-030 AC4, BR-014; INT-006.1-.4; TC-083, TC-085 photo
// part, TC-144 UI part). Synthetic page images only: tiny byte arrays with a JPEG/PNG header that
// states the pixel size (nothing is decoded).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw/http';
import { server } from '@/mocks/server';
import { STORAGE_ORIGIN, api, fixtures } from '@/mocks/handlers';
import { AppShell } from '@/shell/AppShell';
import type { Locale } from '@/i18n';
import { UploadView } from './UploadView';
import { MAX_FILE_BYTES } from './upload-flow';
import { jpegHeader, pngHeader } from './test-images';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => '/upload',
}));

type Call = { method: string; url: string; path: string; body?: unknown; bytes?: Uint8Array };
let calls: Call[] = [];

beforeEach(() => {
  calls = [];
  server.events.on('request:start', async ({ request }) => {
    const url = new URL(request.url);
    const call: Call = { method: request.method, url: request.url, path: url.pathname };
    if (request.method === 'POST' && url.pathname === '/api/v1/cv-uploads') {
      call.body = await request.clone().json();
    }
    if (request.method === 'PUT') call.bytes = new Uint8Array(await request.clone().arrayBuffer());
    calls.push(call);
  });
});
afterEach(() => server.events.removeAllListeners());

const signedIn = { status: 'signedIn', session: fixtures.session } as const;
const creates = () => calls.filter((c) => c.method === 'POST' && c.path === '/api/v1/cv-uploads');
const puts = () => calls.filter((c) => c.method === 'PUT');

function renderUpload(locale: Locale = 'en') {
  return render(
    <AppShell session={signedIn} initialLocale={locale}>
      <UploadView pollIntervalMs={20} />
    </AppShell>,
  );
}

/** A page photo: a JPEG header of the given size, then a marker byte so each photo differs. */
function photo(n: number, width = 1200, height = 1600, mark = n): File {
  return new File([jpegHeader(width, height), new Uint8Array([mark])], `trang-${n}.jpg`, {
    type: 'image/jpeg',
  });
}

function startCapture() {
  fireEvent.click(screen.getByTestId('take-photos'));
  return screen.getByTestId('photo-input') as HTMLInputElement;
}

function add(input: HTMLInputElement, ...files: File[]) {
  fireEvent.change(input, { target: { files } });
}

const thumbs = () => screen.queryAllByTestId('photo-thumb');
const names = () => thumbs().map((t) => t.getAttribute('data-file-name'));
const done = () => screen.getByTestId('photos-done') as HTMLButtonElement;
const inThumb = (i: number, id: string) => within(thumbs()[i]!).getByTestId(id);

async function settled() {
  await waitFor(() => expect(done().disabled).toBe(false));
}

describe('take photos', () => {
  it('the input opens the rear camera; thumbnails can be moved and removed; Done sends one capture in that order (TC-083)', async () => {
    renderUpload();
    const input = startCapture();
    expect(input.getAttribute('capture')).toBe('environment');
    expect(input.getAttribute('accept')).toBe('image/*');
    const shots = [1, 2, 3, 4].map((n) => photo(n));
    for (const s of shots) add(input, s);
    expect(thumbs()).toHaveLength(4);
    expect(thumbs().map((t) => t.getAttribute('data-index'))).toEqual(['0', '1', '2', '3']);
    await settled();

    // Page 3 first, then remove page 4: [3, 1, 2].
    fireEvent.click(inThumb(2, 'photo-move-up'));
    fireEvent.click(inThumb(1, 'photo-move-up'));
    expect(names()).toEqual(['trang-3.jpg', 'trang-1.jpg', 'trang-2.jpg', 'trang-4.jpg']);
    fireEvent.click(inThumb(3, 'photo-remove'));
    fireEvent.click(inThumb(1, 'photo-move-down'));
    fireEvent.click(inThumb(2, 'photo-move-up'));
    expect(names()).toEqual(['trang-3.jpg', 'trang-1.jpg', 'trang-2.jpg']);
    expect((inThumb(0, 'photo-move-up') as HTMLButtonElement).disabled).toBe(true);
    expect((inThumb(2, 'photo-move-down') as HTMLButtonElement).disabled).toBe(true);
    for (const id of ['photo-move-up', 'photo-move-down', 'photo-remove']) {
      expect(inThumb(0, id).classList.contains('touch-target')).toBe(true);
    }
    expect(done().classList.contains('touch-target')).toBe(true);

    fireEvent.click(done());
    await waitFor(() =>
      expect(screen.getByTestId('upload-status').getAttribute('data-status')).toBe('PARSED'),
    );
    const order = [shots[2]!, shots[0]!, shots[1]!];
    expect(creates()).toHaveLength(1);
    expect(creates()[0]?.body).toEqual({
      kind: 'photos',
      consentSource: 'job_portal',
      files: order.map((f) => ({ fileName: f.name, mimeType: 'image/jpeg', sizeBytes: f.size })),
    });
    // The bytes PUT to target i are photo i of the new order (the marker byte is the page number).
    expect(puts()).toHaveLength(3);
    for (const [i, f] of order.entries()) {
      const put = puts().find(
        (p) => p.url.startsWith(`${STORAGE_ORIGIN}/incoming/`) && p.url.includes(`/${i}?`),
      );
      expect(put?.bytes?.length).toBe(f.size);
      expect(put?.bytes?.[put.bytes.length - 1]).toBe(Number(f.name.match(/\d+/)?.[0]));
    }
    // The capture was sent: the thumbnails are gone.
    expect(thumbs()).toHaveLength(0);
  });

  it('Cancel drops the photos without any call', async () => {
    renderUpload();
    const input = startCapture();
    add(input, photo(1), photo(2));
    expect(thumbs()).toHaveLength(2);
    fireEvent.click(screen.getByTestId('photos-cancel'));
    expect(thumbs()).toHaveLength(0);
    expect(screen.getByTestId('take-photos')).toBeTruthy();
    expect(creates()).toHaveLength(0);
  });

  it('an 11th photo is refused on the page with TOO_MANY_PAGES (TC-085)', async () => {
    renderUpload('vi');
    const input = startCapture();
    for (let n = 1; n <= 10; n++) add(input, photo(n));
    expect(thumbs()).toHaveLength(10);
    add(input, photo(11));
    expect(thumbs()).toHaveLength(10);
    const error = screen.getByTestId('upload-error');
    expect(error.getAttribute('data-code')).toBe('TOO_MANY_PAGES');
    expect(error.textContent).toBe('Mỗi lần chụp chỉ được tối đa 10 ảnh.');
    await settled();
  });

  it('a photo over 10 MB is not added; the message names it (AC1)', async () => {
    renderUpload();
    const input = startCapture();
    const big = new File([jpegHeader(100, 100), new Uint8Array(MAX_FILE_BYTES)], 'trang-lon.jpg', {
      type: 'image/jpeg',
    });
    add(input, photo(1), big);
    expect(names()).toEqual(['trang-1.jpg']);
    const error = screen.getByTestId('upload-error');
    expect(error.getAttribute('data-code')).toBe('UPLOAD_TOO_LARGE');
    expect(error.textContent).toContain('trang-lon.jpg');
  });
});

describe('a photo over 40 megapixels (FE-020 AC6, TC-144 UI part)', () => {
  it('is marked on its thumbnail before upload; the others stay; Done waits until it is removed', async () => {
    renderUpload();
    const input = startCapture();
    // A: normal, B: 41 MP JPEG, C: exactly 40 MP PNG (allowed: Q-055 boundary).
    const a = photo(1);
    const b = new File([jpegHeader(8000, 5125)], 'trang-2.jpg', { type: 'image/jpeg' });
    const c = new File([pngHeader(8000, 5000)], 'trang-3.png', { type: 'image/png' });
    add(input, a, b, c);
    await waitFor(() => expect(thumbs()[1]?.getAttribute('data-problem')).toBe('IMAGE_TOO_LARGE'));
    expect(thumbs()[0]?.getAttribute('data-problem')).toBeNull();
    expect(thumbs()[2]?.getAttribute('data-problem')).toBeNull();
    expect(inThumb(1, 'photo-problem').textContent).toBe(
      'Photo is too large (over 40 megapixels). Switch the camera to its normal photo mode and retake it.',
    );
    const error = screen.getByTestId('upload-error');
    expect(error.getAttribute('data-code')).toBe('IMAGE_TOO_LARGE');
    expect(error.textContent).toContain('Page 2');
    expect(done().disabled).toBe(true);
    fireEvent.click(done());
    expect(creates()).toHaveLength(0);
    expect(puts()).toHaveLength(0);

    // Reorder still works; then remove B: Done sends A and C without taking them again.
    fireEvent.click(inThumb(1, 'photo-move-up'));
    expect(names()).toEqual(['trang-2.jpg', 'trang-1.jpg', 'trang-3.png']);
    fireEvent.click(inThumb(0, 'photo-remove'));
    expect(screen.queryByTestId('upload-error')).toBeNull();
    await settled();
    fireEvent.click(done());
    await waitFor(() => expect(creates()).toHaveLength(1));
    expect(
      (creates()[0]?.body as { files: { fileName: string }[] }).files.map((f) => f.fileName),
    ).toEqual(['trang-1.jpg', 'trang-3.png']);
  });

  it('400 IMAGE_TOO_LARGE with details.photoIndex marks that photo with the backend text; the others stay', async () => {
    server.use(
      http.post(api('/cv-uploads/:uploadId/complete'), () =>
        HttpResponse.json(
          {
            code: 'IMAGE_TOO_LARGE',
            message_vi:
              'Ảnh quá lớn (trên 40 megapixel). Hãy chuyển camera sang chế độ chụp thường và chụp lại.',
            message_en:
              'Photo is too large (over 40 megapixels). Switch the camera to its normal photo mode and retake it.',
            details: { photoIndex: 1, megapixels: 48.2 },
          },
          { status: 400 },
        ),
      ),
    );
    renderUpload('vi');
    const input = startCapture();
    // HEIC: the page cannot read the size, so the backend decides.
    const heic = new File([new Uint8Array([0, 0, 0, 24])], 'trang-2.heic', { type: '' });
    add(input, photo(1), heic, photo(3));
    await settled();
    fireEvent.click(done());
    await waitFor(() => expect(thumbs()[1]?.getAttribute('data-problem')).toBe('IMAGE_TOO_LARGE'));
    expect(names()).toEqual(['trang-1.jpg', 'trang-2.heic', 'trang-3.jpg']);
    expect(inThumb(1, 'photo-problem').textContent).toBe(
      'Ảnh quá lớn (trên 40 megapixel). Hãy chuyển camera sang chế độ chụp thường và chụp lại.',
    );
    expect(screen.getByTestId('upload-error').getAttribute('data-code')).toBe('IMAGE_TOO_LARGE');
    expect(screen.queryByTestId('upload-spinner')).toBeNull();
    expect(screen.queryByTestId('upload-retry')).toBeNull();
    expect(done().disabled).toBe(true);
    expect((creates()[0]?.body as { files: { mimeType: string }[] }).files[1]?.mimeType).toBe('');

    // Retake page 2: remove it, take a new one, move it to its place, Done again.
    server.resetHandlers();
    fireEvent.click(inThumb(1, 'photo-remove'));
    add(screen.getByTestId('photo-input') as HTMLInputElement, photo(2, 1200, 1600, 22));
    fireEvent.click(inThumb(2, 'photo-move-up'));
    await settled();
    fireEvent.click(done());
    await waitFor(() =>
      expect(screen.getByTestId('upload-status').getAttribute('data-status')).toBe('PARSED'),
    );
    expect(creates()).toHaveLength(2);
  });

  it('400 UPLOAD_UNREADABLE without details refuses the whole capture with its text', async () => {
    server.use(
      http.post(api('/cv-uploads/:uploadId/complete'), () =>
        HttpResponse.json(
          {
            code: 'UPLOAD_UNREADABLE',
            message_vi: 'Không đọc được ảnh, hãy chụp lại.',
            message_en: 'The photo cannot be read; please take it again.',
          },
          { status: 400 },
        ),
      ),
    );
    renderUpload();
    const input = startCapture();
    add(input, photo(1), photo(2));
    await settled();
    fireEvent.click(done());
    const error = await screen.findByTestId('upload-error');
    expect(error.getAttribute('data-code')).toBe('UPLOAD_UNREADABLE');
    expect(error.textContent).toBe('The photo cannot be read; please take it again.');
    expect(thumbs()).toHaveLength(2);
    expect(thumbs().every((t) => t.getAttribute('data-problem') === null)).toBe(true);
  });
});
