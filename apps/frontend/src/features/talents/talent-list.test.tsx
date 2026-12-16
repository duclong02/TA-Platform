// T-027 talent list and search (FE-010 AC1/AC2, INT-004.1, NFR-005; TC-037 list part, TC-126 FE
// part). Mocks follow contracts/openapi.yaml. Synthetic talents only (@example.test, 000xxxx phones).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw/http';
import { server } from '@/mocks/server';
import { api, fixtures, unavailableResponse } from '@/mocks/handlers';
import { AppShell } from '@/shell/AppShell';
import type { Locale } from '@/i18n';
import { resetCatalogues } from '@/features/pickers/catalogues';
import { TalentListView, resetTalentSearchMemory } from './TalentListView';

type Call = { method: string; url: string; body?: unknown };
let calls: Call[] = [];

const signedIn = { status: 'signedIn', session: fixtures.session } as const;
const [an, duc, mau] = fixtures.talents;

beforeEach(() => {
  resetCatalogues();
  resetTalentSearchMemory();
  calls = [];
  server.events.on('request:start', async ({ request }) => {
    const body = request.method === 'POST' ? await request.clone().json() : undefined;
    calls.push({ method: request.method, url: request.url, body });
  });
});

afterEach(() => {
  server.events.removeAllListeners();
  localStorage.clear();
  sessionStorage.clear();
});

function renderList(locale: Locale = 'en', sleep?: (s: number) => Promise<void>) {
  return render(
    <AppShell session={signedIn} initialLocale={locale}>
      <TalentListView sleep={sleep} />
    </AppShell>,
  );
}

const searches = () =>
  calls.filter((c) => c.method === 'POST' && c.url.endsWith('/api/v1/talents/search'));
const rows = () => screen.queryAllByTestId('talent-row');
const names = () => rows().map((r) => within(r).getByTestId('talent-name').textContent);

function search(text: string) {
  fireEvent.change(screen.getByLabelText('Search talents'), { target: { value: text } });
  fireEvent.click(screen.getByTestId('talent-search-submit'));
}

describe('talent list (FE-010 AC1, INT-004.1)', () => {
  it('shows the FE-010 columns for every talent, newest first as returned', async () => {
    renderList();
    const table = await screen.findByTestId('talents-table');
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((h) => h.textContent),
    ).toEqual([
      'Name',
      'Headline',
      'Primary phone',
      'Primary email',
      'Province',
      'Owner',
      'Review status',
      'Last updated',
    ]);
    expect(names()).toEqual([an!.fullName, duc!.fullName, mau!.fullName]);
    const first = within(rows()[0]!);
    expect(first.getByTestId('talent-headline').textContent).toBe(an!.headline);
    expect(first.getByTestId('talent-phone').textContent).toBe(an!.primaryPhone);
    expect(first.getByTestId('talent-email').textContent).toBe(an!.primaryEmail);
    expect(first.getByTestId('talent-owner').textContent).toBe(an!.owner.displayName);
    expect(first.getByTestId('talent-review-status').getAttribute('data-review-status')).toBe(
      'checked',
    );
    expect(first.getByTestId('talent-review-status').textContent).toBe('Checked');
    // Province name from the app-session cache (INT-010.0, ambient).
    await waitFor(() => expect(first.getByTestId('talent-province').textContent).toBe('Hà Nội'));
    // Asia/Ho_Chi_Minh (D-09): 03:30 UTC is 10:30.
    expect(first.getByTestId('talent-updated').textContent).toContain('10:30');
    expect(first.getByRole('link', { name: an!.fullName }).getAttribute('href')).toBe(
      `/talents/view?id=${an!.id}`,
    );
    // Empty optional fields stay empty.
    expect(within(rows()[1]!).getByTestId('talent-email').textContent).toBe('');
    expect(within(rows()[2]!).getByTestId('talent-province').textContent).toBe('');
  });

  it('first load: one listTalents with only paging in the body, plus listProvinces', async () => {
    renderList();
    await screen.findByTestId('talents-table');
    expect(searches().map((c) => c.body)).toEqual([{ page: 1, pageSize: 25 }]);
    await waitFor(() =>
      expect(
        calls.filter((c) => !c.url.endsWith('/talents/search')).map((c) => new URL(c.url).pathname),
      ).toEqual(['/api/v1/provinces']),
    );
    expect(calls.some((c) => c.url.includes('/users'))).toBe(false);
  });

  it('shows Vietnamese labels by default', async () => {
    renderList('vi');
    await screen.findByTestId('talents-table');
    expect(screen.getByRole('heading', { level: 1, name: 'Ứng viên' })).toBeTruthy();
    expect(screen.getByLabelText('Tìm ứng viên')).toBeTruthy();
    expect(within(rows()[1]!).getByTestId('talent-review-status').textContent).toBe(
      'Chưa kiểm tra',
    );
  });

  it('rows carry the talent id; "Add a talent" links to the create page', async () => {
    renderList();
    await screen.findByTestId('talents-table');
    expect(rows().map((r) => r.getAttribute('data-talent-id'))).toEqual([an!.id, duc!.id, mau!.id]);
    expect(screen.getByTestId('create-talent').getAttribute('href')).toBe('/talents/new');
    expect(screen.getByTestId('create-talent').textContent).toBe('Add a talent');
  });

  it('is offered in the navigation to every signed-in user', async () => {
    renderList();
    expect(screen.getByRole('link', { name: 'Talents' }).getAttribute('href')).toBe('/talents');
    await screen.findByTestId('talents-table');
  });
});

describe('search and filter (FE-010 AC2)', () => {
  it('sends the search text in the POST body and shows the matches', async () => {
    renderList();
    await screen.findByTestId('talents-table');
    search('  duc ');
    await waitFor(() => expect(names()).toEqual([duc!.fullName]));
    expect(searches().map((c) => c.body)).toEqual([
      { page: 1, pageSize: 25 },
      { q: 'duc', page: 1, pageSize: 25 },
    ]);
  });

  it('the review-status filter applies at once and keeps the search text', async () => {
    renderList();
    await screen.findByTestId('talents-table');
    fireEvent.change(screen.getByLabelText('Search talents'), {
      target: { value: 'example.test' },
    });
    fireEvent.change(screen.getByLabelText('Review status'), { target: { value: 'unchecked' } });
    await waitFor(() => expect(names()).toEqual([mau!.fullName]));
    expect(searches().at(-1)!.body).toEqual({
      q: 'example.test',
      reviewStatus: 'unchecked',
      page: 1,
      pageSize: 25,
    });
    fireEvent.change(screen.getByLabelText('Review status'), { target: { value: '' } });
    await waitFor(() => expect(names()).toEqual([an!.fullName, mau!.fullName]));
    expect(searches().at(-1)!.body).toEqual({ q: 'example.test', page: 1, pageSize: 25 });
  });

  it('a phone search finds the talent', async () => {
    renderList();
    await screen.findByTestId('talents-table');
    search('092 000 2002');
    await waitFor(() => expect(names()).toEqual([duc!.fullName]));
  });

  it('TC-126: the search text never reaches a URL or browser storage', async () => {
    const canaries = ['Nguyễn Văn An', '0910001001', 'an.nguyen@example.test'];
    const before = window.location.href;
    renderList();
    await screen.findByTestId('talents-table');
    for (const canary of canaries) {
      search(canary);
      await waitFor(() => expect(searches().at(-1)!.body).toMatchObject({ q: canary }));
      await screen.findByTestId('talents-table');
    }
    expect(window.location.href).toBe(before);
    const urls = calls.map((c) => decodeURIComponent(c.url)).join(' ');
    const stored = [
      ...Object.values({ ...localStorage }),
      ...Object.values({ ...sessionStorage }),
    ].join(' ');
    for (const canary of canaries) {
      expect(urls).not.toContain(canary);
      expect(stored).not.toContain(canary);
    }
    expect(searches().every((c) => new URL(c.url).search === '')).toBe(true);
  });

  it('coming back to the list (Back) restores the last search from page memory', async () => {
    const first = renderList();
    await screen.findByTestId('talents-table');
    search('duc');
    fireEvent.change(screen.getByLabelText('Review status'), { target: { value: 'unchecked' } });
    await waitFor(() => expect(names()).toEqual([duc!.fullName]));
    first.unmount();
    calls = [];
    renderList();
    expect((screen.getByLabelText('Search talents') as HTMLInputElement).value).toBe('duc');
    expect((screen.getByLabelText('Review status') as HTMLSelectElement).value).toBe('unchecked');
    await waitFor(() => expect(names()).toEqual([duc!.fullName]));
    expect(searches().map((c) => c.body)).toEqual([
      { q: 'duc', reviewStatus: 'unchecked', page: 1, pageSize: 25 },
    ]);
  });

  it('typing alone does not search; the text is sent only on submit', async () => {
    renderList();
    await screen.findByTestId('talents-table');
    fireEvent.change(screen.getByLabelText('Search talents'), { target: { value: 'an' } });
    await new Promise((r) => setTimeout(r, 20));
    expect(searches()).toHaveLength(1);
  });
});

describe('pagination', () => {
  it('pages with the page number in the body and keeps the search', async () => {
    server.use(
      http.post(api('/talents/search'), async ({ request }) => {
        const body = (await request.json()) as { page: number };
        return HttpResponse.json({
          items: body.page === 1 ? [an, duc] : [mau],
          page: body.page,
          pageSize: 25,
          total: 30,
        });
      }),
    );
    renderList();
    await screen.findByTestId('talents-table');
    search('example.test');
    await screen.findByText('Page 1 of 2');
    expect(screen.getByText('30 talents')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await screen.findByText('Page 2 of 2');
    await waitFor(() => expect(names()).toEqual([mau!.fullName]));
    expect(searches().at(-1)!.body).toEqual({ q: 'example.test', page: 2, pageSize: 25 });
    expect((screen.getByRole('button', { name: 'Next page' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    // A new search starts again at page 1.
    search('duc');
    await waitFor(() =>
      expect(searches().at(-1)!.body).toEqual({ q: 'duc', page: 1, pageSize: 25 }),
    );
  });
});

describe('states (loading, empty, error, permission-denied)', () => {
  it('loading, then the empty state for a search without results', async () => {
    renderList();
    expect(screen.getByRole('status').textContent).toContain('Loading');
    await screen.findByTestId('talents-table');
    search('khong co ai');
    expect((await screen.findByTestId('talents-empty')).textContent).toContain(
      'No talents match this search.',
    );
    expect(screen.queryByTestId('talents-table')).toBeNull();
  });

  it('an empty pool says there are no talents yet', async () => {
    server.use(
      http.post(api('/talents/search'), () =>
        HttpResponse.json({ items: [], page: 1, pageSize: 25, total: 0 }),
      ),
    );
    renderList();
    expect(await screen.findByText('No talents yet.')).toBeTruthy();
  });

  it('error with "Try again", which searches again with the same body', async () => {
    let n = 0;
    server.use(
      http.post(api('/talents/search'), () =>
        ++n === 1
          ? HttpResponse.json(
              { code: 'INTERNAL', message_vi: 'Lỗi hệ thống.', message_en: 'Server error.' },
              { status: 500 },
            )
          : HttpResponse.json({ items: [an], page: 1, pageSize: 25, total: 1 }),
      ),
    );
    renderList();
    expect((await screen.findByRole('alert')).textContent).toContain('Server error.');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(names()).toEqual([an!.fullName]));
    expect(searches().map((c) => c.body)).toEqual([
      { page: 1, pageSize: 25 },
      { page: 1, pageSize: 25 },
    ]);
  });

  it('403 shows permission-denied', async () => {
    server.use(
      http.post(api('/talents/search'), () =>
        HttpResponse.json(fixtures.forbidden, { status: 403 }),
      ),
    );
    renderList();
    expect(await screen.findByRole('heading', { name: 'Access denied' })).toBeTruthy();
  });

  it('503: banner, one retry after Retry-After, then the list', async () => {
    let n = 0;
    server.use(
      http.post(api('/talents/search'), () =>
        ++n === 1
          ? unavailableResponse('5')
          : HttpResponse.json({ items: [an], page: 1, pageSize: 25, total: 1 }),
      ),
    );
    const sleep = vi.fn(async () => {});
    renderList('en', sleep);
    await waitFor(() => expect(names()).toEqual([an!.fullName]));
    expect(sleep).toHaveBeenCalledExactlyOnceWith(5);
  });

  it('the province code shows while the province list is unavailable', async () => {
    server.use(
      http.get(api('/provinces'), () =>
        HttpResponse.json(
          { code: 'INTERNAL', message_vi: 'Lỗi.', message_en: 'Error.' },
          { status: 500 },
        ),
      ),
    );
    renderList();
    await screen.findByTestId('talents-table');
    await new Promise((r) => setTimeout(r, 20));
    expect(within(rows()[0]!).getByTestId('talent-province').textContent).toBe('P01');
  });
});
