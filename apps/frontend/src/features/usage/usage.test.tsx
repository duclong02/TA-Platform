// T-052 usage panel (FE-040 AC2, BE-044 AC1, INT-011.2; TC-046 UI part). Selectors:
// tests/e2e/src/admin.ts. Mocks follow contracts/openapi.yaml; synthetic data.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw/http';
import type { ResponseBody } from '@tahub/contracts';
import { server } from '@/mocks/server';
import { api, fixtures } from '@/mocks/handlers';
import { AppShell } from '@/shell/AppShell';
import type { Locale } from '@/i18n';
import { UsageView } from './UsageView';

type Usage = ResponseBody<'getUsage', 200>;
const GIB = 1024 ** 3;
const asAdmin = { status: 'signedIn', session: fixtures.adminSession } as const;
const asRecruiter = { status: 'signedIn', session: fixtures.session } as const;

let calls: string[] = [];
beforeEach(() => {
  calls = [];
  server.events.on('request:start', ({ request }) => {
    calls.push(new URL(request.url).pathname);
  });
});
afterEach(() => server.events.removeAllListeners());

const meter = (ratio: number, limitBytes = GIB) => ({
  usedBytes: Math.round(ratio * limitBytes),
  limitBytes,
  ratio,
  warning: ratio >= 0.8,
});
function answer(usage: Partial<Usage>) {
  server.use(
    http.get(api('/admin/usage'), () => HttpResponse.json<Usage>({ ...fixtures.usage, ...usage })),
  );
}

function open(
  session: typeof asAdmin | typeof asRecruiter = asAdmin,
  locale: Locale = 'en',
  sleep?: (s: number) => Promise<void>,
) {
  render(
    <AppShell session={session} initialLocale={locale}>
      <UsageView sleep={sleep} />
    </AppShell>,
  );
}

const panel = () => screen.findByTestId('usage-panel');
const database = () => screen.getByTestId('usage-database');
const storage = () => screen.getByTestId('usage-storage');
const warningIn = (el: HTMLElement) => within(el).queryByTestId('usage-warning');

describe('usage numbers (BE-044 AC1)', () => {
  it('shows used size against the limit, with the API numbers as data attributes', async () => {
    answer({ database: meter(0.25), storage: meter(0.5, 10 * GIB) });
    open();
    await panel();
    expect(database().getAttribute('data-used-bytes')).toBe(String(GIB / 4));
    expect(database().getAttribute('data-limit-bytes')).toBe(String(GIB));
    expect(database().getAttribute('data-warning')).toBe('false');
    expect(database().textContent).toContain('256 MB of 1 GB (25%)');
    expect(storage().textContent).toContain('5 GB of 10 GB (50%)');
    expect(within(database()).getByRole('progressbar', { name: 'Database' })).toBeTruthy();
    expect(within(storage()).getByRole('progressbar', { name: 'File storage' })).toBeTruthy();
    expect(calls.filter((c) => c === '/api/v1/admin/usage')).toHaveLength(1);
  });

  it('formats numbers for Vietnamese', async () => {
    answer({ database: meter(0.001953125 * 1.5) });
    open(asAdmin, 'vi');
    await panel();
    expect(database().textContent).toContain('3 MB trên 1 GB (0,2%)');
  });

  it('warns in words from 80.0% and not at 79.9%, without rounding 79.9% up', async () => {
    answer({ database: meter(0.7999), storage: meter(0.8, 10 * GIB) });
    open();
    await panel();
    expect(warningIn(database())).toBeNull();
    expect(database().textContent).toContain('(79.9%)');
    expect(database().getAttribute('data-warning')).toBe('false');
    expect(storage().getAttribute('data-warning')).toBe('true');
    expect(warningIn(storage())!.textContent).toMatch(/80% or more/);
  });

  it('follows the API flag, and a meter over its limit stays readable', async () => {
    answer({ database: meter(1.2) });
    open();
    await panel();
    expect(warningIn(database())).toBeTruthy();
    expect(database().textContent).toContain('1.2 GB of 1 GB (120%)');
    expect(within(database()).getByRole('progressbar').getAttribute('value')).toBe('1');
  });

  it('shows the last backup time in Vietnam time', async () => {
    answer({ lastBackupAt: '2026-12-19T19:00:00.000Z' });
    open();
    await panel();
    const backup = screen.getByTestId('usage-last-backup');
    expect(backup.getAttribute('data-at')).toBe('2026-12-19T19:00:00.000Z');
    expect(backup.textContent).toContain('Dec 20, 2026');
    expect(backup.textContent).toContain('2:00');
  });

  it.each([null, undefined])('says there is no backup yet when it is %s', async (lastBackupAt) => {
    answer({ lastBackupAt });
    open();
    await panel();
    const backup = screen.getByTestId('usage-last-backup');
    expect(backup.getAttribute('data-at')).toBe('');
    expect(backup.textContent).toContain('No backup yet');
  });
});

describe('usage states', () => {
  it('shows loading, then an error with retry and no meters (never zero)', async () => {
    let fail = true;
    server.use(
      http.get(api('/admin/usage'), () =>
        fail
          ? HttpResponse.json(
              { code: 'INTERNAL_ERROR', message_vi: 'Lỗi hệ thống.', message_en: 'Broken.' },
              { status: 500 },
            )
          : HttpResponse.json(fixtures.usage),
      ),
    );
    open();
    expect(screen.getByRole('status').textContent).toContain('Loading');
    const error = await screen.findByTestId('usage-error');
    expect(error.getAttribute('role')).toBe('alert');
    expect(error.textContent).toContain('Broken.');
    expect(screen.queryByTestId('usage-database')).toBeNull();
    expect(screen.queryByTestId('usage-storage')).toBeNull();
    fail = false;
    fireEvent.click(within(error).getByRole('button', { name: 'Try again' }));
    await panel();
    expect(screen.queryByTestId('usage-error')).toBeNull();
  });

  it('503: banner, one retry after Retry-After, then the numbers (FE-020 AC7)', async () => {
    let n = 0;
    server.use(
      http.get(api('/admin/usage'), () =>
        ++n === 1
          ? HttpResponse.json(fixtures.unavailable, {
              status: 503,
              headers: { 'Retry-After': '60' },
            })
          : HttpResponse.json(fixtures.usage),
      ),
    );
    let wake: () => void = () => undefined;
    const sleep = vi.fn(() => new Promise<void>((r) => (wake = r)));
    open(asAdmin, 'en', sleep);
    expect((await screen.findByRole('alert')).textContent).toContain('temporarily unavailable');
    wake();
    await panel();
    expect(n).toBe(2);
  });

  it('a 403 answer is the permission-denied state', async () => {
    server.use(
      http.get(api('/admin/usage'), () =>
        HttpResponse.json(
          { code: 'FORBIDDEN', message_vi: 'Không có quyền.', message_en: 'Not allowed.' },
          { status: 403 },
        ),
      ),
    );
    open();
    expect(await screen.findByRole('heading', { name: 'Access denied' })).toBeTruthy();
    expect(screen.queryByTestId('usage-panel')).toBeNull();
  });
});

describe('roles (BR-002)', () => {
  it('an Admin has the menu item', async () => {
    open();
    await panel();
    expect(document.querySelector('nav a[href="/admin/usage"]')).toBeTruthy();
  });

  it('a Recruiter: no menu item, permission denied, no getUsage call', async () => {
    open(asRecruiter);
    expect(screen.getByRole('heading', { name: 'Access denied' })).toBeTruthy();
    expect(document.querySelector('nav a[href="/admin/usage"]')).toBeNull();
    expect(screen.queryByTestId('usage-panel')).toBeNull();
    await new Promise((r) => setTimeout(r, 20));
    expect(calls).toEqual([]);
  });

  it('has Vietnamese labels', async () => {
    open(asAdmin, 'vi');
    await panel();
    expect(screen.getByRole('heading', { level: 1, name: 'Mức sử dụng' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: 'Cơ sở dữ liệu' })).toBeTruthy();
  });
});
