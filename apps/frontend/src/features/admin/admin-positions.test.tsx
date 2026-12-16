// T-030 positions (FE-030 AC1 Admin part, BE-020 AC2, INT-010.1/.2; TC-045 UI part). Synthetic data.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw/http';
import { server } from '@/mocks/server';
import { api, fixtures } from '@/mocks/handlers';
import { AppShell } from '@/shell/AppShell';
import { positionsCache, resetCatalogues } from '@/features/pickers/catalogues';
import { PositionPicker } from '@/features/pickers/Pickers';
import { PositionsAdminView } from './PositionsAdminView';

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

function renderPage(session: typeof asAdmin | typeof asRecruiter = asAdmin) {
  return render(
    <AppShell session={session} initialLocale="en">
      <PositionsAdminView />
      <PositionPicker id="picker" value={null} onChange={() => {}} />
    </AppShell>,
  );
}

const rowFor = (title: string) =>
  screen
    .getAllByTestId('position-row')
    .find((r) => within(r).getByTestId('position-row-title').textContent === title)!;
const puts = () => calls.filter((c) => c.method === 'PUT');
const pickerOptions = () =>
  within(screen.getByLabelText('Position'))
    .getAllByRole('option')
    .map((o) => o.textContent);

describe('positions page (FE-030 AC1 Admin, INT-010.2)', () => {
  it('lists every position with level and department; one listPositions shared with pickers', async () => {
    renderPage();
    await screen.findByTestId('positions-table');
    expect(screen.getAllByTestId('position-row')).toHaveLength(3);
    expect(
      screen
        .getAllByTestId('position-row')
        .map((r) => r.getAttribute('data-position-id'))
        .sort(),
    ).toEqual(fixtures.positions.items.map((p) => p.id).sort());
    const free = rowFor('Quản lý kho vận');
    expect(within(free).getByTestId('position-row-department').textContent).toBe(
      'No department (free title)',
    );
    expect(
      within(rowFor('Chuyên viên cao cấp Kế toán quản trị')).getByTestId('position-row-level')
        .textContent,
    ).toBe('CVCC Chuyên viên cao cấp');
    expect(calls.filter((c) => c.path === '/api/v1/positions')).toHaveLength(1);
  });

  it('adds a free-title position without a department; pickers show it at once', async () => {
    renderPage();
    await screen.findByTestId('positions-table');
    fireEvent.click(screen.getByTestId('position-add'));
    const form = screen.getByTestId('position-form');
    fireEvent.change(within(form).getByLabelText('Level'), { target: { value: 'QL' } });
    fireEvent.change(within(form).getByLabelText('Title'), {
      target: { value: '  Quản lý cửa hàng ' },
    });
    fireEvent.click(within(form).getByTestId('position-save'));
    expect((await screen.findByTestId('position-saved')).textContent).toBe(
      'Saved: Quản lý cửa hàng.',
    );
    expect(puts()).toHaveLength(1);
    expect(puts()[0]!.path).toMatch(
      /^\/api\/v1\/positions\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(puts()[0]!.body).toEqual({
      levelCode: 'QL',
      departmentCode: null,
      title: 'Quản lý cửa hàng',
    });
    expect(screen.getAllByTestId('position-row')).toHaveLength(4);
    expect(pickerOptions()).toContain('Quản lý cửa hàng (QL)');
    expect(calls.filter((c) => c.path === '/api/v1/positions')).toHaveLength(1);
  });

  it('edits a position with its version', async () => {
    renderPage();
    await screen.findByTestId('positions-table');
    const target = fixtures.positions.items[1]!;
    fireEvent.click(within(rowFor(target.title)).getByTestId('position-edit'));
    const form = screen.getByTestId('position-form');
    expect((within(form).getByLabelText('Department') as HTMLSelectElement).value).toBe('KDTT');
    fireEvent.change(within(form).getByLabelText('Title'), {
      target: { value: 'Nhân viên Kinh doanh' },
    });
    fireEvent.change(within(form).getByLabelText('Department'), { target: { value: '' } });
    fireEvent.click(within(form).getByTestId('position-save'));
    await screen.findByTestId('position-saved');
    expect(puts()).toEqual([
      {
        method: 'PUT',
        path: `/api/v1/positions/${target.id}`,
        body: { levelCode: 'NV', departmentCode: null, title: 'Nhân viên Kinh doanh', version: 1 },
      },
    ]);
    expect(
      within(rowFor('Nhân viên Kinh doanh')).getByTestId('position-row-department').textContent,
    ).toBe('No department (free title)');
  });

  it('VERSION_CONFLICT shows the message and a reload', async () => {
    server.use(
      http.put(api('/positions/:positionId'), () =>
        HttpResponse.json(
          {
            code: 'VERSION_CONFLICT',
            message_vi: 'Dữ liệu đã được người khác thay đổi.',
            message_en: 'Someone else changed this.',
            details: { current: { version: 2, updatedAt: '2027-01-15T03:00:00Z' } },
          },
          { status: 409 },
        ),
      ),
    );
    renderPage();
    await screen.findByTestId('positions-table');
    fireEvent.click(within(screen.getAllByTestId('position-row')[0]!).getByTestId('position-edit'));
    fireEvent.click(screen.getByTestId('position-save'));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Someone else changed this.');
    fireEvent.click(within(alert).getByRole('button', { name: 'Reload the positions' }));
    await screen.findByTestId('positions-table');
    await waitFor(() =>
      expect(calls.filter((c) => c.path === '/api/v1/positions')).toHaveLength(2),
    );
    expect(screen.queryByTestId('position-form')).toBeNull();
  });

  it('Save stays disabled until a level and a title are given', async () => {
    renderPage();
    await screen.findByTestId('positions-table');
    fireEvent.click(screen.getByTestId('position-add'));
    const submit = screen.getByTestId('position-save') as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Level'), { target: { value: 'NV' } });
    expect(submit.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'X' } });
    expect(submit.disabled).toBe(false);
  });
});

describe('Recruiters (BR-002)', () => {
  it('see permission-denied and no edit controls; the picker still works', async () => {
    renderPage(asRecruiter);
    expect(screen.getByRole('heading', { name: 'Access denied' })).toBeTruthy();
    expect(screen.queryByTestId('position-add')).toBeNull();
    await waitFor(() => expect(positionsCache.getState().status).toBe('success'));
    expect(pickerOptions().length).toBeGreaterThan(1);
    expect(document.querySelector('nav a[href="/admin/positions"]')).toBeNull();
  });

  it('Admins have the menu item', async () => {
    renderPage();
    expect(screen.getByRole('link', { name: 'Positions' }).getAttribute('href')).toBe(
      '/admin/positions',
    );
    // Let the positions load finish here, so it is not counted by the next test.
    await screen.findByTestId('positions-table');
    await waitFor(() => expect(positionsCache.getState().status).toBe('success'));
  });
});
