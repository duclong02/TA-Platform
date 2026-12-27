// T-050 permanent delete (FE-011 AC4, INT-009.1, BR-002; TC-041 UI part). Selectors:
// tests/e2e/src/admin.ts. Mocks follow contracts/openapi.yaml; synthetic data.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw/http';
import { server } from '@/mocks/server';
import { api, fixtures } from '@/mocks/handlers';
import { AppShell } from '@/shell/AppShell';
import type { Locale } from '@/i18n';
import { resetCatalogues } from '@/features/pickers/catalogues';
import { TalentProfileView } from './TalentProfileView';

const nav = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: nav.replace, push: vi.fn() }),
  usePathname: () => '/talents/view',
  useSearchParams: () => new URLSearchParams(),
}));

const talent = fixtures.talent;
const asAdmin = { status: 'signedIn', session: fixtures.adminSession } as const;
const asRecruiter = { status: 'signedIn', session: fixtures.session } as const;

let deletes: string[] = [];
beforeEach(() => {
  resetCatalogues();
  nav.replace.mockClear();
  deletes = [];
  server.events.on('request:start', ({ request }) => {
    if (request.method === 'DELETE') deletes.push(new URL(request.url).pathname);
  });
});
afterEach(() => server.events.removeAllListeners());

async function open(
  session: typeof asAdmin | typeof asRecruiter = asAdmin,
  locale: Locale = 'en',
  sleep?: (s: number) => Promise<void>,
) {
  render(
    <AppShell session={session} initialLocale={locale}>
      <TalentProfileView talentId={talent.id} sleep={sleep} />
    </AppShell>,
  );
  await screen.findByTestId('talent-form');
}

const button = () => screen.getByTestId('talent-delete');
const input = () => screen.getByTestId('talent-delete-input') as HTMLInputElement;
const confirm = () => screen.getByTestId('talent-delete-confirm') as HTMLButtonElement;
const phrase = () => screen.getByTestId('talent-delete-phrase').textContent!;
const type = (value: string) => fireEvent.change(input(), { target: { value } });

describe('who sees "Delete permanently" (FE-011 AC4, BR-002)', () => {
  it('an Admin does; no dialog until it is pressed', async () => {
    await open();
    expect(button().textContent).toBe('Delete permanently');
    expect(screen.queryByTestId('talent-delete-dialog')).toBeNull();
  });

  it('a Recruiter does not have it in the page at all', async () => {
    await open(asRecruiter);
    expect(screen.queryByTestId('talent-delete')).toBeNull();
    expect(screen.queryByText('Delete permanently')).toBeNull();
  });
});

describe('typed confirmation', () => {
  it('names the talent, shows the phrase and keeps confirm disabled until it matches', async () => {
    await open();
    fireEvent.click(button());
    const dialog = screen.getByRole('dialog');
    expect(dialog.getAttribute('data-testid')).toBe('talent-delete-dialog');
    expect(dialog.textContent).toContain(talent.fullName);
    expect(phrase()).toBe('delete');
    expect(confirm().disabled).toBe(true);
    type(`${phrase()} x`);
    expect(confirm().disabled).toBe(true);
    type(phrase().slice(0, -1));
    expect(confirm().disabled).toBe(true);
    type(phrase());
    expect(confirm().disabled).toBe(false);
  });

  it.each([
    ['as shown', 'xóa'],
    ['with the other tone placement', 'xoá'],
    ['decomposed (NFD)', 'xóa'.normalize('NFD')],
    ['capitalised by the keyboard', 'Xóa '],
  ])('Vietnamese: accepts the phrase %s', async (_, typed) => {
    await open(asAdmin, 'vi');
    fireEvent.click(button());
    expect(phrase()).toBe('xóa');
    type(typed);
    expect(confirm().disabled).toBe(false);
  });

  it('Vietnamese: the word without its tone mark is not enough', async () => {
    await open(asAdmin, 'vi');
    fireEvent.click(button());
    type('xoa');
    expect(confirm().disabled).toBe(true);
  });

  it('cancel closes, sends nothing and forgets what was typed', async () => {
    await open();
    fireEvent.click(button());
    type('delete');
    fireEvent.click(screen.getByTestId('talent-delete-cancel'));
    expect(screen.queryByTestId('talent-delete-dialog')).toBeNull();
    fireEvent.click(button());
    expect(input().value).toBe('');
    expect(deletes).toEqual([]);
  });

  it('submitting the form without the phrase sends nothing', async () => {
    await open();
    fireEvent.click(button());
    fireEvent.submit(input().closest('form')!);
    await new Promise((r) => setTimeout(r, 20));
    expect(deletes).toEqual([]);
  });
});

describe('deleting (INT-009.1)', () => {
  async function confirmDelete() {
    fireEvent.click(button());
    type('delete');
    fireEvent.click(confirm());
  }

  it('sends one deleteTalent and goes back to the list, replacing the deleted page', async () => {
    await open();
    await confirmDelete();
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith('/talents'));
    expect(deletes).toEqual([`/api/v1/talents/${talent.id}`]);
  });

  it('cannot be sent twice or cancelled while it runs', async () => {
    let release: () => void = () => undefined;
    server.use(
      http.delete(api('/talents/:talentId'), async () => {
        await new Promise<void>((r) => (release = r));
        return new HttpResponse(null, { status: 204 });
      }),
    );
    await open();
    await confirmDelete();
    await waitFor(() => expect(confirm().disabled).toBe(true));
    const cancel = screen.getByTestId('talent-delete-cancel') as HTMLButtonElement;
    expect(cancel.disabled).toBe(true);
    fireEvent.submit(input().closest('form')!);
    await waitFor(() => expect(deletes).toHaveLength(1));
    release();
    await waitFor(() => expect(nav.replace).toHaveBeenCalledTimes(1));
    expect(deletes).toHaveLength(1);
  });

  it('a failure stays in the dialog with the server message; nothing navigates', async () => {
    server.use(
      http.delete(api('/talents/:talentId'), () =>
        HttpResponse.json(
          { code: 'FORBIDDEN', message_vi: 'Không có quyền.', message_en: 'Not allowed.' },
          { status: 403 },
        ),
      ),
    );
    await open();
    await confirmDelete();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Not allowed.');
    expect(screen.getByTestId('talent-delete-dialog').contains(alert)).toBe(true);
    expect(nav.replace).not.toHaveBeenCalled();
    expect(confirm().disabled).toBe(false);
  });

  it('503: shows the banner and retries once after Retry-After (FE-020 AC7)', async () => {
    let n = 0;
    server.use(
      http.delete(api('/talents/:talentId'), () =>
        ++n === 1
          ? HttpResponse.json(fixtures.unavailable, {
              status: 503,
              headers: { 'Retry-After': '60' },
            })
          : new HttpResponse(null, { status: 204 }),
      ),
    );
    let wake: () => void = () => undefined;
    const sleep = vi.fn(() => new Promise<void>((r) => (wake = r)));
    await open(asAdmin, 'en', sleep);
    await confirmDelete();
    expect((await screen.findByRole('alert')).textContent).toContain('temporarily unavailable');
    expect(sleep).toHaveBeenCalledWith(60);
    wake();
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith('/talents'));
    expect(deletes).toHaveLength(2);
  });
});
