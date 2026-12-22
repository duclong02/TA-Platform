// T-046 review queue and review screen (FE-021 AC1-AC4, BE-035/Q-054; INT-007.1-.4, .2b, .4d,
// .4v; TC-086, TC-087, TC-088, TC-146 UI parts). Mocks follow contracts/openapi.yaml; synthetic
// data only.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { http, HttpResponse } from 'msw/http';
import { server } from '@/mocks/server';
import { CV_LINK_URL, PARSE_ITEM_ID, api, fixtures, parseItem } from '@/mocks/handlers';
import { AppShell } from '@/shell/AppShell';
import type { Locale } from '@/i18n';
import { resetCatalogues } from '@/features/pickers/catalogues';
import { ReviewQueueView } from './ParseItemLists';
import { ReviewItemView } from './ParseItemViews';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => '/review',
  useSearchParams: () => new URLSearchParams(),
}));

type Call = { method: string; path: string; search: string; body?: unknown };
let calls: Call[] = [];

beforeEach(() => {
  resetCatalogues();
  calls = [];
  server.events.on('request:start', async ({ request }) => {
    const url = new URL(request.url);
    const body = request.method === 'POST' ? await request.clone().json() : undefined;
    calls.push({ method: request.method, path: url.pathname, search: url.search, body });
  });
});
afterEach(() => server.events.removeAllListeners());

const signedIn = { status: 'signedIn', session: fixtures.session } as const;
const AMBIENT = /\/(auth\/sessions\/current|value-lists|provinces|positions)$/;
const ops = () =>
  calls
    .filter((c) => !AMBIENT.test(c.path))
    .map((c) => `${c.method} ${c.path.replace('/api/v1', '')}`);
const approves = () => calls.filter((c) => c.path.endsWith('/approve'));

const T1 = fixtures.talents[0]!;
const T2 = fixtures.talents[1]!;
const match = (t: typeof T1) => ({
  talentId: t.id,
  fullName: t.fullName,
  primaryPhone: t.primaryPhone ?? null,
  primaryEmail: t.primaryEmail ?? null,
  matchedOn: [{ type: 'phone' as const, value: t.primaryPhone ?? '0910001001' }],
  updatedAt: t.updatedAt,
});
const conflictBody = {
  code: 'VERSION_CONFLICT',
  message_vi: 'Đã thay đổi (mẫu).',
  message_en: 'Changed (sample).',
  details: {
    current: {
      version: 2,
      status: 'APPROVED',
      updatedAt: '2027-01-15T04:00:00Z',
      updatedBy: { id: fixtures.users.admin.id, displayName: 'Nguyễn Văn Quản' },
    },
  },
};

function renderWith(ui: ReactNode, locale: Locale = 'en') {
  return render(
    <AppShell session={signedIn} initialLocale={locale}>
      {ui}
    </AppShell>,
  );
}

async function openItem(locale: Locale = 'en') {
  renderWith(<ReviewItemView id={PARSE_ITEM_ID} />, locale);
  await screen.findByTestId('cv-preview');
  await waitFor(() =>
    expect((screen.getByTestId('picker-province') as HTMLSelectElement).disabled).toBe(false),
  );
}

const approve = () => screen.getByTestId('review-approve') as HTMLButtonElement;

describe('review queue (FE-021 AC1, INT-007.1)', () => {
  it('lists PARSED drafts in the answer order with name, upload time, uploader, duplicates', async () => {
    renderWith(<ReviewQueueView />);
    const table = await screen.findByTestId('review-table');
    const rows = within(table).getAllByTestId('review-row');
    expect(rows.map((r) => r.getAttribute('data-item-id'))).toEqual([
      PARSE_ITEM_ID,
      'a5000000-0000-4000-8000-000000000005',
    ]);
    const first = rows[0]!;
    expect(within(first).getByRole('link').getAttribute('href')).toBe(
      `/review/item?id=${PARSE_ITEM_ID}`,
    );
    expect(within(first).getByTestId('review-name').textContent).toBe('Phạm Văn Mẫu');
    expect(within(first).getByTestId('review-uploaded-by').textContent).toBe(
      fixtures.session.user.displayName,
    );
    expect(within(first).getByTestId('review-uploaded-at').querySelector('time')).toBeTruthy();
    expect(within(first).queryByTestId('review-duplicates')).toBeTruthy();
    expect(within(rows[1]!).queryByTestId('review-duplicates')).toBeNull();
    expect(ops()).toEqual(['GET /parse-items']);
    const list = calls.find((c) => c.path.endsWith('/parse-items'));
    expect(new URLSearchParams(list?.search).get('status')).toBe('PARSED');
    expect(screen.queryByTestId('review-empty')).toBeNull();
  });

  it('shows the empty state under the table when nothing waits', async () => {
    server.use(
      http.get(api('/parse-items'), () =>
        HttpResponse.json({ items: [], page: 1, pageSize: 50, total: 0 }),
      ),
    );
    renderWith(<ReviewQueueView />, 'vi');
    expect((await screen.findByTestId('review-empty')).textContent).toBe(
      'Không có bản nháp nào chờ duyệt.',
    );
    expect(screen.getByTestId('review-table')).toBeTruthy();
  });

  it('both lists are in the menu of every signed-in user', async () => {
    renderWith(<ReviewQueueView />);
    await screen.findByTestId('review-table');
    const nav = screen.getByRole('navigation');
    expect(within(nav).getByRole('link', { name: 'Review queue' }).getAttribute('href')).toBe(
      '/review',
    );
    expect(within(nav).getByRole('link', { name: 'Failed CVs' }).getAttribute('href')).toBe(
      '/failed',
    );
  });
});

describe('review screen (FE-021 AC2, INT-007.2-.4)', () => {
  it('getParseItem then getCvFileLink; the preview uses the signed link; fields and consent from the draft', async () => {
    server.use(
      http.get(api('/parse-items/:parseItemId'), () =>
        HttpResponse.json(parseItem({ consentDefault: { source: 'email' } })),
      ),
    );
    await openItem();
    expect(ops()).toEqual([
      `GET /parse-items/${PARSE_ITEM_ID}`,
      'GET /cv-files/a3000000-0000-4000-8000-000000000003/link',
    ]);
    expect(screen.getByTestId('cv-preview').getAttribute('src')).toBe(CV_LINK_URL);
    expect((screen.getByTestId('field-fullName') as HTMLInputElement).value).toBe('Phạm Văn Mẫu');
    expect((screen.getByTestId('consent-source') as HTMLSelectElement).value).toBe('email');
    expect(screen.getByTestId('review-back').getAttribute('href')).toBe('/review');
    expect(screen.queryByTestId('review-partial-notice')).toBeNull();
  });

  it('edit and approve: version, talent, consent sent once; the result links the talent; no reload', async () => {
    await openItem();
    fireEvent.change(screen.getByTestId('field-fullName'), { target: { value: 'Phạm Văn Sửa' } });
    fireEvent.click(approve());
    const approved = await screen.findByTestId('review-approved');
    expect(within(approved).getByTestId('review-talent-link').getAttribute('href')).toBe(
      '/talents/view?id=1a2b3c4d-0009-4a00-8000-000000000009',
    );
    expect(approves()).toHaveLength(1);
    const body = approves()[0]?.body as { talent: Record<string, unknown> };
    expect(body).toMatchObject({
      version: 1,
      talent: { fullName: 'Phạm Văn Sửa' },
      consent: { source: 'job_portal' },
    });
    expect(body).not.toHaveProperty('duplicateDecision');
    expect(body.talent.applications).toBeUndefined();
    expect(body.talent.ownerId).toBeUndefined();
    expect(ops().filter((o) => o.startsWith('GET /parse-items'))).toHaveLength(1);
    expect(screen.queryByTestId('review-approve')).toBeNull();
  });

  it('at most one application (approval takes one `application`)', async () => {
    await openItem();
    const apps = screen.getByTestId('section-applications');
    fireEvent.click(within(apps).getByTestId('group-add'));
    expect(within(apps).queryByTestId('group-add')).toBeNull();
    fireEvent.click(approve());
    await screen.findByTestId('review-approved');
    expect((approves()[0]?.body as { application?: unknown }).application).toMatchObject({
      statusCode: 'NEW',
    });
  });

  it('Back leaves the draft: nothing is written (INT-007.2b)', async () => {
    await openItem();
    fireEvent.change(screen.getByTestId('field-fullName'), { target: { value: 'Không lưu' } });
    expect(calls.filter((c) => c.method !== 'GET')).toEqual([]);
    expect(screen.getByTestId('review-back').tagName).toBe('A');
  });

  it('possible duplicates are listed at once; Approve waits; Merge into the chosen one (Q-054)', async () => {
    server.use(
      http.get(api('/parse-items/:parseItemId'), () =>
        HttpResponse.json(parseItem({ possibleDuplicates: [match(T1), match(T2)] })),
      ),
    );
    await openItem();
    const panel = screen.getByTestId('duplicate-panel');
    expect(within(panel).getAllByTestId('duplicate-match')).toHaveLength(2);
    expect(approve().disabled).toBe(true);
    const merge = within(panel).getByTestId('duplicate-merge') as HTMLButtonElement;
    expect(merge.disabled).toBe(true);
    const target = within(panel)
      .getAllByTestId('duplicate-match')
      .find((m) => m.getAttribute('data-talent-id') === T2.id)!;
    fireEvent.click(within(target).getByTestId('duplicate-merge-target'));
    fireEvent.click(merge);
    await screen.findByTestId('review-approved');
    expect((approves()[0]?.body as { duplicateDecision: unknown }).duplicateDecision).toEqual({
      decision: 'MERGE',
      acknowledgedMatchIds: [T1.id, T2.id],
      mergeIntoTalentId: T2.id,
      takeFields: [],
    });
  });

  it('Keep separate acknowledges every listed match', async () => {
    server.use(
      http.get(api('/parse-items/:parseItemId'), () =>
        HttpResponse.json(parseItem({ possibleDuplicates: [match(T1)] })),
      ),
    );
    await openItem();
    fireEvent.click(screen.getByTestId('duplicate-keep-separate'));
    await screen.findByTestId('review-approved');
    expect((approves()[0]?.body as { duplicateDecision: unknown }).duplicateDecision).toEqual({
      decision: 'KEEP_SEPARATE',
      acknowledgedMatchIds: [T1.id],
    });
  });

  it('a 409 DUPLICATE_DECISION_REQUIRED on approve shows the panel (INT-007.4d)', async () => {
    server.use(
      http.post(api('/parse-items/:parseItemId/approve'), () =>
        HttpResponse.json(
          {
            code: 'DUPLICATE_DECISION_REQUIRED',
            message_vi: 'Cần quyết định trùng lặp (mẫu).',
            message_en: 'A duplicate decision is required (sample).',
            details: { matches: [match(T1)] },
          },
          { status: 409 },
        ),
      ),
    );
    await openItem();
    fireEvent.click(approve());
    expect(await screen.findByTestId('duplicate-panel')).toBeTruthy();
    expect(approve().disabled).toBe(true);
    expect(screen.queryByTestId('review-approved')).toBeNull();
  });

  it('a 409 VERSION_CONFLICT says who approved first; no reload, Approve gone (INT-007.4v)', async () => {
    server.use(
      http.post(api('/parse-items/:parseItemId/approve'), () =>
        HttpResponse.json(conflictBody, { status: 409 }),
      ),
    );
    await openItem();
    fireEvent.click(approve());
    const conflict = await screen.findByTestId('review-conflict');
    expect(conflict.getAttribute('role')).toBe('alert');
    expect(conflict.textContent).toBe('Already approved by Nguyễn Văn Quản.');
    expect(screen.queryByTestId('review-approve')).toBeNull();
    expect(screen.queryByTestId('review-approved')).toBeNull();
    expect(ops().filter((o) => o.startsWith('GET /parse-items'))).toHaveLength(1);
  });

  it('a file that cannot be previewed shows "cannot be previewed"', async () => {
    server.use(
      http.get(api('/cv-files/:cvFileId/link'), () =>
        HttpResponse.json({ url: null, expiresAt: null, previewable: false }),
      ),
    );
    renderWith(<ReviewItemView id={PARSE_ITEM_ID} />);
    expect((await screen.findByTestId('cv-preview-unavailable')).textContent).toBe(
      'This file cannot be previewed.',
    );
    expect(screen.queryByTestId('cv-preview')).toBeNull();
  });

  it.each([
    [1, 3, 'en', 'Only page 1 was read; check the rest by hand.'],
    [2, 5, 'en', 'Only pages 1–2 were read; check the rest by hand.'],
    [3, 5, 'vi', 'Chỉ đọc được các trang 1–3; hãy kiểm tra phần còn lại bằng tay.'],
    [4, 4, 'en', null],
    [null, null, 'en', null],
  ] as const)(
    'FE-021 AC4: %s of %s pages read (%s)',
    async (pagesRead, totalPages, locale, text) => {
      server.use(
        http.get(api('/parse-items/:parseItemId'), () =>
          HttpResponse.json(parseItem({ pagesRead, totalPages })),
        ),
      );
      renderWith(<ReviewItemView id={PARSE_ITEM_ID} />, locale);
      await screen.findByTestId('cv-preview');
      expect(screen.queryByTestId('review-partial-notice')?.textContent ?? null).toBe(text);
    },
  );

  it('a draft that is no longer PARSED is not editable', async () => {
    server.use(
      http.get(api('/parse-items/:parseItemId'), () =>
        HttpResponse.json(parseItem({ status: 'APPROVED', talentId: T1.id })),
      ),
    );
    renderWith(<ReviewItemView id={PARSE_ITEM_ID} />);
    expect((await screen.findByTestId('parse-item-closed')).textContent).toContain(
      'This draft was already approved.',
    );
    expect(screen.queryByTestId('review-approve')).toBeNull();
  });

  it('a bad id makes no call', () => {
    renderWith(<ReviewItemView id="not-an-id" />);
    expect(screen.getByTestId('parse-item-not-found')).toBeTruthy();
    expect(ops()).toEqual([]);
  });
});
