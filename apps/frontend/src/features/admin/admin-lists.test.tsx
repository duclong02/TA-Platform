// T-030 value lists (FE-040 AC1, BE-010 AC5, INT-010.3; TC-045 UI part, TC-025 UI part).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw/http';
import { server } from '@/mocks/server';
import { api, fixtures } from '@/mocks/handlers';
import { AppShell } from '@/shell/AppShell';
import type { Locale } from '@/i18n';
import { resetCatalogues } from '@/features/pickers/catalogues';
import { ChannelPicker, StatusPicker } from '@/features/pickers/Pickers';
import { ValueListsAdminView } from './ValueListsAdminView';

type Call = { method: string; path: string; body?: unknown };
let calls: Call[] = [];

beforeEach(() => {
  resetCatalogues();
  calls = [];
  server.events.on('request:start', async ({ request }) => {
    const body = request.method === 'PUT' ? await request.clone().json() : undefined;
    calls.push({ method: request.method, path: new URL(request.url).pathname, body });
  });
});
afterEach(() => server.events.removeAllListeners());

const asAdmin = { status: 'signedIn', session: fixtures.adminSession } as const;
const asRecruiter = { status: 'signedIn', session: fixtures.session } as const;

function renderPage(session: typeof asAdmin | typeof asRecruiter = asAdmin, locale: Locale = 'en') {
  return render(
    <AppShell session={session} initialLocale={locale}>
      <ValueListsAdminView />
      <StatusPicker id="sp" value={null} onChange={() => {}} />
      <ChannelPicker id="cp" value={null} onChange={() => {}} />
    </AppShell>,
  );
}

const list = (kind: 'status' | 'channel') => screen.getByTestId(`value-list-${kind}`);
const valueRow = (kind: 'status' | 'channel', code: string) =>
  within(list(kind))
    .getAllByTestId('value-row')
    .find((r) => r.getAttribute('data-code') === code)!;
const puts = () => calls.filter((c) => c.method === 'PUT');
const options = (label: string) =>
  within(screen.getByLabelText(label))
    .getAllByRole('option')
    .map((o) => o.textContent);

describe('status and channel lists (FE-040 AC1, INT-010.3)', () => {
  it('shows both lists with VI and EN labels; in-use values cannot be removed', async () => {
    renderPage();
    await screen.findByTestId('value-list-status');
    expect(within(list('status')).getAllByTestId('value-row')).toHaveLength(7);
    const tiktok = valueRow('channel', 'TIKTOK');
    expect((within(tiktok).getByTestId('value-label-vi') as HTMLInputElement).value).toBe('TikTok');
    expect((within(tiktok).getByTestId('value-hidden') as HTMLInputElement).checked).toBe(true);
    expect(within(tiktok).queryByTestId('value-delete')).toBeNull();
    expect(within(tiktok).getByTestId('value-in-use')).toBeTruthy();
    expect(within(valueRow('channel', 'FACEBOOK')).getByTestId('value-delete')).toBeTruthy();
    expect(calls.filter((c) => c.path === '/api/v1/value-lists')).toHaveLength(1);
  });

  it('renames and hides a status: whole list sent with the version; pickers follow', async () => {
    renderPage();
    await screen.findByTestId('value-list-status');
    const row = valueRow('status', 'NOT_DECIDED');
    fireEvent.change(within(row).getByTestId('value-label-vi'), {
      target: { value: 'Đang cân nhắc' },
    });
    fireEvent.change(within(row).getByTestId('value-label-en'), {
      target: { value: 'Considering' },
    });
    fireEvent.click(within(valueRow('status', 'WITHDRAWN')).getByTestId('value-hidden'));
    fireEvent.click(within(list('status')).getByTestId('value-list-save'));
    expect((await screen.findByTestId('list-saved')).textContent).toBe('List saved.');
    const body = puts()[0]!.body as { version: number; values: { code: string }[] };
    expect(puts()[0]!.path).toBe('/api/v1/value-lists/status');
    expect(body.version).toBe(1);
    expect(body.values).toHaveLength(7);
    expect(body.values[1]).toEqual({
      code: 'NOT_DECIDED',
      label_vi: 'Đang cân nhắc',
      label_en: 'Considering',
      hidden: false,
    });
    expect(body.values[6]).toMatchObject({ code: 'WITHDRAWN', hidden: true });
    // Pickers use the saved list (no reload): renamed, and the hidden value is not offered.
    await waitFor(() => expect(options('Application status')).toContain('Considering'));
    expect(options('Application status')).not.toContain('Withdrawn');
    expect(calls.filter((c) => c.path === '/api/v1/value-lists')).toHaveLength(1);
  });

  it('adds a new channel and removes an unused one', async () => {
    renderPage();
    await screen.findByTestId('value-list-channel');
    fireEvent.click(within(valueRow('channel', 'FACEBOOK')).getByTestId('value-delete'));
    fireEvent.click(within(list('channel')).getByTestId('value-add'));
    const rows = within(list('channel')).getAllByTestId('value-row');
    const added = rows[rows.length - 1]!;
    const save = within(list('channel')).getByTestId('value-list-save') as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(within(added).getByTestId('value-code'), { target: { value: 'zalo' } });
    fireEvent.change(within(added).getByTestId('value-label-vi'), { target: { value: 'Zalo' } });
    fireEvent.change(within(added).getByTestId('value-label-en'), { target: { value: 'Zalo' } });
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    await screen.findByTestId('list-saved');
    const body = puts()[0]!.body as { values: { code: string }[] };
    expect(body.values.map((v) => v.code)).toEqual([
      'CHO_TOT',
      'TIKTOK',
      'LINKEDIN',
      'REFERRAL',
      'JOB_PORTAL',
      'OTHER',
      'ZALO',
    ]);
  });

  it('a bad or repeated code blocks saving', async () => {
    renderPage();
    await screen.findByTestId('value-list-channel');
    fireEvent.click(within(list('channel')).getByTestId('value-add'));
    const rows = within(list('channel')).getAllByTestId('value-row');
    const added = rows[rows.length - 1]!;
    fireEvent.change(within(added).getByTestId('value-label-vi'), { target: { value: 'X' } });
    fireEvent.change(within(added).getByTestId('value-label-en'), { target: { value: 'X' } });
    fireEvent.change(within(added).getByTestId('value-code'), { target: { value: '1ABC' } });
    expect(screen.getByText(/A new code uses capital letters/)).toBeTruthy();
    fireEvent.change(within(added).getByTestId('value-code'), { target: { value: 'OTHER' } });
    expect(screen.getByText('Each code may appear only once.')).toBeTruthy();
    expect(
      (within(list('channel')).getByTestId('value-list-save') as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('VALUE_IN_USE from the server is shown (vi)', async () => {
    server.use(
      http.put(api('/value-lists/:kind'), () =>
        HttpResponse.json(
          {
            code: 'VALUE_IN_USE',
            message_vi: 'Giá trị đang được dùng.',
            message_en: 'This value is in use.',
          },
          { status: 409 },
        ),
      ),
    );
    renderPage(asAdmin, 'vi');
    await screen.findByTestId('value-list-channel');
    fireEvent.click(within(valueRow('channel', 'OTHER')).getByTestId('value-delete'));
    fireEvent.click(within(list('channel')).getByTestId('value-list-save'));
    expect((await within(list('channel')).findByRole('alert')).textContent).toContain(
      'Giá trị đang được dùng.',
    );
  });

  it('the default status NEW can be renamed but not removed or hidden (decision #25)', async () => {
    renderPage();
    await screen.findByTestId('value-list-status');
    const row = valueRow('status', 'NEW');
    expect(within(row).queryByTestId('value-delete')).toBeNull();
    expect(within(row).queryByTestId('value-in-use')).toBeNull();
    const hint = within(row).getByTestId('value-default');
    expect(hint.textContent).toBe('Default status: can be renamed, not removed or hidden');
    const hidden = within(row).getByTestId('value-hidden') as HTMLInputElement;
    expect(hidden.disabled).toBe(true);
    expect(hidden.getAttribute('aria-describedby')).toBe(hint.id);
    // Other unused statuses keep their controls; a channel coded NEW would not be special.
    const other = valueRow('status', 'NOT_DECIDED');
    expect(within(other).getByTestId('value-delete')).toBeTruthy();
    expect((within(other).getByTestId('value-hidden') as HTMLInputElement).disabled).toBe(false);
    // Renaming NEW is saved with hidden: false.
    fireEvent.change(within(row).getByTestId('value-label-en'), { target: { value: 'Applied' } });
    fireEvent.click(within(list('status')).getByTestId('value-list-save'));
    await screen.findByTestId('list-saved');
    const body = puts()[0]!.body as { values: unknown[] };
    expect(body.values[0]).toEqual({
      code: 'NEW',
      label_vi: 'Mới',
      label_en: 'Applied',
      hidden: false,
    });
  });

  it('the default-status hint is shown in Vietnamese', async () => {
    renderPage(asAdmin, 'vi');
    await screen.findByTestId('value-list-status');
    expect(within(valueRow('status', 'NEW')).getByTestId('value-default').textContent).toBe(
      'Trạng thái mặc định: có thể đổi tên, không thể xóa hoặc ẩn',
    );
  });

  it('Recruiters see permission-denied and no edit controls', async () => {
    renderPage(asRecruiter);
    expect(screen.getByRole('heading', { name: 'Access denied' })).toBeTruthy();
    expect(screen.queryByTestId('value-list-status')).toBeNull();
    expect(document.querySelector('nav a[href="/admin/lists"]')).toBeNull();
    // Let the pickers' load finish here, so it is not counted by the next test.
    await waitFor(() => expect(options('Application status').length).toBeGreaterThan(1));
  });
});
