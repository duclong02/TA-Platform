// T-047 failed list and manual entry (FE-022 AC1-AC5, BE-034, Q-020, Q-038; INT-008.1-.3, .3d,
// .3v; TC-089, TC-090 UI parts). Mocks follow contracts/openapi.yaml; synthetic data only.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { http, HttpResponse } from 'msw/http';
import { server } from '@/mocks/server';
import {
  CV_LINK_URL,
  FAILED_ITEM_ID,
  api,
  failedReasons,
  fixtures,
  parseItem,
} from '@/mocks/handlers';
import { AppShell } from '@/shell/AppShell';
import type { Locale } from '@/i18n';
import { resetCatalogues } from '@/features/pickers/catalogues';
import { FailedListView } from './ParseItemLists';
import { FailedItemView } from './ParseItemViews';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => '/failed',
  useSearchParams: () => new URLSearchParams(),
}));

type Call = { method: string; path: string; search: string; body?: unknown };
let calls: Call[] = [];

const failedItem = (over: Parameters<typeof parseItem>[0] = {}) =>
  parseItem({
    id: FAILED_ITEM_ID,
    status: 'FAILED',
    draft: { fullName: 'Tên Parser Đọc Được' },
    reasons: failedReasons,
    version: 3,
    pagesRead: 1,
    totalPages: 3,
    ...over,
  });

beforeEach(() => {
  resetCatalogues();
  calls = [];
  server.events.on('request:start', async ({ request }) => {
    const url = new URL(request.url);
    const body = ['POST', 'PATCH'].includes(request.method)
      ? await request.clone().json()
      : undefined;
    calls.push({ method: request.method, path: url.pathname, search: url.search, body });
  });
  server.use(http.get(api('/parse-items/:parseItemId'), () => HttpResponse.json(failedItem())));
});
afterEach(() => server.events.removeAllListeners());

const signedIn = { status: 'signedIn', session: fixtures.session } as const;
const AMBIENT = /\/(auth\/sessions\/current|value-lists|provinces|positions)$/;
const ops = () =>
  calls
    .filter((c) => !AMBIENT.test(c.path))
    .map((c) => `${c.method} ${c.path.replace('/api/v1', '')}`);
const resolves = () => calls.filter((c) => c.path.endsWith('/resolve-manually'));
const PHONE = fixtures.talents[0]!.primaryPhone as string;

function renderWith(ui: ReactNode, locale: Locale = 'en') {
  return render(
    <AppShell session={signedIn} initialLocale={locale}>
      {ui}
    </AppShell>,
  );
}

async function openItem(locale: Locale = 'en') {
  renderWith(<FailedItemView id={FAILED_ITEM_ID} />, locale);
  await screen.findByTestId('cv-preview');
  await waitFor(() =>
    expect((screen.getByTestId('picker-province') as HTMLSelectElement).disabled).toBe(false),
  );
}

function fill(name: string, phone?: string) {
  fireEvent.change(screen.getByTestId('field-fullName'), { target: { value: name } });
  if (!phone) return;
  const contacts = screen.getByTestId('section-contacts');
  fireEvent.click(within(contacts).getByTestId('group-add'));
  const item = within(contacts).getAllByTestId('group-item').at(-1)!;
  fireEvent.change(item.querySelector('[data-field="type"]')!, { target: { value: 'phone' } });
  fireEvent.change(item.querySelector('[data-field="value"]')!, { target: { value: phone } });
}

describe('failed list (FE-022 AC1, INT-008.1)', () => {
  it('lists FAILED items with their reasons; a language switch changes them without a call', async () => {
    renderWith(<FailedListView />, 'vi');
    const table = await screen.findByTestId('failed-table');
    const row = within(table).getByTestId('failed-row');
    expect(row.getAttribute('data-item-id')).toBe(FAILED_ITEM_ID);
    expect(within(row).getByRole('link').getAttribute('href')).toBe(
      `/failed/item?id=${FAILED_ITEM_ID}`,
    );
    const reasons = within(row).getByTestId('failed-reasons');
    expect(reasons.querySelector('[data-code="CONTACT_MISSING"]')?.textContent).toBe(
      'Không tìm thấy số điện thoại hoặc email (mẫu).',
    );
    expect(reasons.querySelectorAll('[data-code]')).toHaveLength(2);
    expect(within(row).getByTestId('failed-uploaded-at').querySelector('time')).toBeTruthy();
    const list = calls.find((c) => c.path.endsWith('/parse-items'));
    expect(new URLSearchParams(list?.search).get('status')).toBe('FAILED');

    fireEvent.change(screen.getByRole('combobox', { name: /Ngôn ngữ|Language/ }), {
      target: { value: 'en' },
    });
    await waitFor(() =>
      expect(reasons.querySelector('[data-code="NAME_MISSING"]')?.textContent).toBe(
        'No name found (sample).',
      ),
    );
    expect(ops().filter((o) => o === 'GET /parse-items')).toHaveLength(1);
  });

  it('pressing the menu item of the open list loads it again (a fresh INT-008.1)', async () => {
    renderWith(<FailedListView />);
    await screen.findByTestId('failed-row');
    const nav = screen.getByRole('navigation');
    fireEvent.click(within(nav).getByRole('link', { name: 'Failed CVs' }));
    await waitFor(() => expect(ops().filter((o) => o === 'GET /parse-items')).toHaveLength(2));
    await screen.findByTestId('failed-row');
  });

  it('shows the empty state under the table', async () => {
    server.use(
      http.get(api('/parse-items'), () =>
        HttpResponse.json({ items: [], page: 1, pageSize: 50, total: 0 }),
      ),
    );
    renderWith(<FailedListView />);
    expect((await screen.findByTestId('failed-empty')).textContent).toBe('No failed CVs.');
    expect(screen.getByTestId('failed-table')).toBeTruthy();
  });
});

describe('manual entry (FE-022 AC2-AC5, INT-008.2-.3)', () => {
  it('getParseItem then getCvFileLink; reasons and preview; the form starts EMPTY (Q-020)', async () => {
    await openItem();
    expect(ops()).toEqual([
      `GET /parse-items/${FAILED_ITEM_ID}`,
      'GET /cv-files/a3000000-0000-4000-8000-000000000003/link',
    ]);
    expect(screen.getByTestId('cv-preview').getAttribute('src')).toBe(CV_LINK_URL);
    const reasons = screen.getByTestId('failed-reasons');
    expect(reasons.querySelector('[data-code="CONTACT_MISSING"]')?.textContent).toBe(
      'No phone or email found (sample).',
    );
    expect((screen.getByTestId('field-fullName') as HTMLInputElement).value).toBe('');
    expect(
      within(screen.getByTestId('section-contacts')).queryAllByTestId('group-item'),
    ).toHaveLength(0);
    expect((screen.getByTestId('consent-source') as HTMLSelectElement).value).toBe('job_portal');
    expect(screen.queryByTestId('review-partial-notice')).toBeNull();
    expect(screen.getByTestId('failed-back').getAttribute('href')).toBe('/failed');
  });

  it('has no discard, retry or replace control (FE-022 AC3, Q-038)', async () => {
    await openItem('vi');
    for (const name of [/discard|bỏ qua|hủy bỏ/i, /retry|thử lại/i, /replace|thay (thế|file)/i]) {
      expect(screen.queryAllByRole('button', { name })).toHaveLength(0);
    }
  });

  it('save resolves the item with the version, entered talent and consent; links the talent', async () => {
    await openItem();
    fill('Lê Văn Nhập', PHONE);
    fireEvent.click(screen.getByTestId('resolve-save'));
    const done = await screen.findByTestId('resolve-done');
    expect(within(done).getByTestId('resolve-talent-link').getAttribute('href')).toBe(
      '/talents/view?id=1a2b3c4d-0009-4a00-8000-000000000009',
    );
    expect(resolves()).toHaveLength(1);
    expect(resolves()[0]?.body).toMatchObject({
      version: 3,
      talent: { fullName: 'Lê Văn Nhập', contacts: [{ type: 'phone', value: PHONE }] },
      consent: { source: 'job_portal' },
    });
    expect(screen.queryByTestId('resolve-save')).toBeNull();
  });

  it('a phone match shows the duplicate panel before saving; Keep separate sends the decision (AC4)', async () => {
    const t = fixtures.talents[0]!;
    let n = 0;
    server.use(
      http.post(api('/parse-items/:parseItemId/resolve-manually'), () => {
        n += 1;
        if (n === 1) {
          return HttpResponse.json(
            {
              code: 'DUPLICATE_DECISION_REQUIRED',
              message_vi: 'Cần quyết định (mẫu).',
              message_en: 'Decision required (sample).',
              details: {
                matches: [
                  {
                    talentId: t.id,
                    fullName: t.fullName,
                    primaryPhone: PHONE,
                    primaryEmail: null,
                    matchedOn: [{ type: 'phone', value: PHONE }],
                    updatedAt: t.updatedAt,
                  },
                ],
              },
            },
            { status: 409 },
          );
        }
        return HttpResponse.json({
          parseItemId: FAILED_ITEM_ID,
          status: 'RESOLVED_MANUALLY',
          talentId: '1a2b3c4d-0009-4a00-8000-000000000009',
          merged: false,
        });
      }),
    );
    await openItem();
    fill('Ứng Viên Trùng', PHONE);
    fireEvent.click(screen.getByTestId('resolve-save'));
    const panel = await screen.findByTestId('duplicate-panel');
    expect(screen.queryByTestId('resolve-done')).toBeNull();
    expect((screen.getByTestId('resolve-save') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(panel).getByTestId('duplicate-keep-separate'));
    await screen.findByTestId('resolve-done');
    expect((resolves()[1]?.body as { duplicateDecision: unknown }).duplicateDecision).toEqual({
      decision: 'KEEP_SEPARATE',
      acknowledgedMatchIds: [t.id],
    });
  });

  it('resolved by someone else first: "Already resolved by <user>"; nothing reloaded (AC5)', async () => {
    server.use(
      http.post(api('/parse-items/:parseItemId/resolve-manually'), () =>
        HttpResponse.json(
          {
            code: 'VERSION_CONFLICT',
            message_vi: 'Đã thay đổi (mẫu).',
            message_en: 'Changed (sample).',
            details: {
              current: {
                version: 4,
                status: 'RESOLVED_MANUALLY',
                updatedAt: '2027-01-15T04:00:00Z',
                updatedBy: { id: fixtures.users.admin.id, displayName: 'Nguyễn Văn Quản' },
              },
            },
          },
          { status: 409 },
        ),
      ),
    );
    await openItem('vi');
    fill('Ngô Văn Chậm', PHONE);
    fireEvent.click(screen.getByTestId('resolve-save'));
    const conflict = await screen.findByTestId('resolve-conflict');
    expect(conflict.getAttribute('role')).toBe('alert');
    expect(conflict.textContent).toBe('Mục này đã được Nguyễn Văn Quản xử lý trước.');
    expect(screen.queryByTestId('resolve-done')).toBeNull();
    expect(screen.queryByTestId('resolve-save')).toBeNull();
    expect(ops().filter((o) => o.startsWith('GET /parse-items'))).toHaveLength(1);
  });

  it('a file that cannot be previewed: "cannot be previewed" next to the reasons; the form still saves', async () => {
    server.use(
      http.get(api('/cv-files/:cvFileId/link'), () =>
        HttpResponse.json({ url: null, expiresAt: null, previewable: false }),
      ),
    );
    renderWith(<FailedItemView id={FAILED_ITEM_ID} />);
    await screen.findByTestId('cv-preview-unavailable');
    expect(screen.getByTestId('failed-reasons')).toBeTruthy();
    fill('Phạm Thị Mất Tệp');
    fireEvent.click(screen.getByTestId('resolve-save'));
    expect(await screen.findByTestId('resolve-done')).toBeTruthy();
  });

  it('an item that is no longer FAILED is not editable', async () => {
    server.use(
      http.get(api('/parse-items/:parseItemId'), () =>
        HttpResponse.json(failedItem({ status: 'RESOLVED_MANUALLY' })),
      ),
    );
    renderWith(<FailedItemView id={FAILED_ITEM_ID} />);
    expect((await screen.findByTestId('parse-item-closed')).textContent).toContain(
      'This item was already entered by hand.',
    );
    expect(screen.queryByTestId('resolve-save')).toBeNull();
  });
});

describe('the lists on a phone (T-075, P-07)', () => {
  it('a wide table scrolls inside a named, focusable region, not the page', async () => {
    renderWith(<FailedListView />);
    const region = (await screen.findByTestId('failed-table')).parentElement!;
    expect(region.className).toBe('table-scroll');
    expect(region.getAttribute('role')).toBe('region');
    expect(region.getAttribute('tabindex')).toBe('0');
    expect(region.getAttribute('aria-label')).toBeTruthy();
  });
});
