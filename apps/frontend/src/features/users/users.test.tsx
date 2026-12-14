// T-019 user management (FE-003 AC1-AC3, BR-001, INT-003.1/.2/.4/.4x; TC-017 frontend part).
// Mocks follow contracts/openapi.yaml (typed MSW handlers). Synthetic users @example.test only.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw/http';
import type { RequestBody } from '@tahub/contracts';
import { server } from '@/mocks/server';
import { api, fixtures, unavailableResponse } from '@/mocks/handlers';
import { AppShell } from '@/shell/AppShell';
import type { Locale } from '@/i18n';
import { UsersView } from './UsersView';

const { admin, recruiter, invited } = fixtures.users;
const asAdmin = { status: 'signedIn', session: fixtures.adminSession } as const;
const asRecruiter = { status: 'signedIn', session: fixtures.session } as const;

type Call = { method: string; path: string; search: string; body?: unknown };
let calls: Call[] = [];

function recordCalls() {
  calls = [];
  server.events.on('request:start', async ({ request }) => {
    const url = new URL(request.url);
    const body = request.method === 'GET' ? undefined : await request.clone().json();
    calls.push({ method: request.method, path: url.pathname, search: url.search, body });
  });
}

afterEach(() => {
  server.events.removeAllListeners();
  localStorage.clear();
  sessionStorage.clear();
});

function renderPage(
  session: typeof asAdmin | typeof asRecruiter = asAdmin,
  locale: Locale = 'en',
  sleep?: (s: number) => Promise<void>,
) {
  recordCalls();
  return render(
    <AppShell session={session} initialLocale={locale}>
      <UsersView sleep={sleep} />
    </AppShell>,
  );
}

const row = (email: string) =>
  screen
    .getAllByTestId('user-row')
    .find((r) => within(r).getByTestId('user-email').textContent === email)!;

const roleOf = (email: string) =>
  within(row(email)).getByTestId('user-role').getAttribute('data-role');
const statusOf = (email: string) =>
  within(row(email)).getByTestId('user-status').getAttribute('data-status');

const writes = () => calls.filter((c) => c.method !== 'GET');

describe('Users page as an Admin (FE-003 AC1, INT-003.1)', () => {
  it('lists every user with email, name, role and status from one listUsers call', async () => {
    renderPage();
    const table = await screen.findByTestId('users-table');
    const headers = within(table)
      .getAllByRole('columnheader')
      .map((h) => h.textContent);
    expect(headers).toEqual(['Email', 'Name', 'Role', 'Status', 'Actions']);
    expect(screen.getAllByTestId('user-row')).toHaveLength(3);
    expect(within(row(admin.email)).getByTestId('user-name').textContent).toBe(admin.displayName);
    expect(roleOf(admin.email)).toBe('ADMIN');
    expect(roleOf(recruiter.email)).toBe('RECRUITER');
    expect(statusOf(invited.email)).toBe('invited');
    expect(within(row(invited.email)).getByTestId('user-status').textContent).toBe('Invited');
    expect(
      (within(row(recruiter.email)).getByTestId('user-role-select') as HTMLSelectElement).value,
    ).toBe('RECRUITER');
    expect(calls.map((c) => `${c.method} ${c.path}${c.search}`)).toEqual([
      'GET /api/v1/users?page=1&pageSize=25',
    ]);
  });

  it('shows the Vietnamese labels by default', async () => {
    renderPage(asAdmin, 'vi');
    await screen.findByTestId('users-table');
    expect(screen.getByRole('heading', { level: 1, name: 'Người dùng' })).toBeTruthy();
    expect(within(row(admin.email)).getByTestId('user-status').textContent).toBe('Đang hoạt động');
    expect(screen.getByRole('combobox', { name: `Vai trò của ${admin.email}` })).toBeTruthy();
  });

  it('shows the loading state, then an error with "Try again" that loads again', async () => {
    let n = 0;
    server.use(
      http.get(api('/users'), () =>
        ++n === 1
          ? HttpResponse.json(
              { code: 'INTERNAL', message_vi: 'Lỗi hệ thống.', message_en: 'Server error.' },
              { status: 500 },
            )
          : HttpResponse.json(fixtures.userList),
      ),
    );
    renderPage();
    expect(screen.getByRole('status').textContent).toContain('Loading');
    expect((await screen.findByRole('alert')).textContent).toContain('Server error.');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByTestId('users-table')).toBeTruthy();
    expect(n).toBe(2);
  });

  it('a 403 from listUsers shows the permission-denied state', async () => {
    server.use(
      http.get(api('/users'), () => HttpResponse.json(fixtures.forbidden, { status: 403 })),
    );
    renderPage();
    expect(await screen.findByRole('heading', { name: 'Access denied' })).toBeTruthy();
    expect(screen.queryByTestId('users-table')).toBeNull();
  });

  it('pages through a long list with the page number only in the query', async () => {
    server.use(
      http.get(api('/users'), ({ request }) => {
        const page = Number(new URL(request.url).searchParams.get('page'));
        return HttpResponse.json({
          ...fixtures.userList,
          items: page === 1 ? fixtures.userList.items : [fixtures.users.invited],
          page,
          total: 26,
        });
      }),
    );
    renderPage();
    await screen.findByTestId('users-table');
    expect(screen.getByText('Page 1 of 2')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await screen.findByText('Page 2 of 2');
    await waitFor(() => expect(screen.getAllByTestId('user-row')).toHaveLength(1));
    expect(calls.map((c) => c.search)).toEqual(['?page=1&pageSize=25', '?page=2&pageSize=25']);
  });
});

describe('invite a user (FE-003 AC1, INT-003.2)', () => {
  const NEW = { email: 'recruiter.c@example.test', displayName: 'Phạm Thị Mới' };

  function fillInvite(role?: 'ADMIN' | 'RECRUITER') {
    fireEvent.click(screen.getByTestId('invite-user'));
    const dialog = screen.getByRole('dialog', { name: 'Invite a user' });
    fireEvent.change(within(dialog).getByLabelText('Email address'), {
      target: { value: `  ${NEW.email} ` },
    });
    fireEvent.change(within(dialog).getByLabelText('Name'), {
      target: { value: NEW.displayName },
    });
    if (role) fireEvent.change(within(dialog).getByLabelText('Role'), { target: { value: role } });
    fireEvent.click(within(dialog).getByTestId('invite-submit'));
    return dialog;
  }

  it('sends inviteUser once, closes the dialog and shows the new invited row', async () => {
    renderPage();
    await screen.findByTestId('users-table');
    fillInvite('ADMIN');
    expect(
      await screen.findByText(`${NEW.displayName} has been invited. A sign-in link was emailed.`),
    ).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(roleOf(NEW.email)).toBe('ADMIN');
    expect(statusOf(NEW.email)).toBe('invited');
    expect(writes()).toEqual([
      {
        method: 'POST',
        path: '/api/v1/users',
        search: '',
        body: { email: NEW.email, displayName: NEW.displayName, role: 'ADMIN' },
      } satisfies Call & { body: RequestBody<'inviteUser'> },
    ]);
    // INT-003 order: no reload of the list after the invite.
    expect(calls.filter((c) => c.method === 'GET')).toHaveLength(1);
    expect(document.activeElement).toBe(screen.getByTestId('invite-user'));
  });

  it('defaults the role to Recruiter', async () => {
    renderPage();
    await screen.findByTestId('users-table');
    fillInvite();
    await screen.findByText(/has been invited/);
    expect((writes()[0]!.body as RequestBody<'inviteUser'>).role).toBe('RECRUITER');
  });

  it('keeps personal data out of the URL and browser storage', async () => {
    const before = window.location.href;
    renderPage();
    await screen.findByTestId('users-table');
    fillInvite();
    await screen.findByText(/has been invited/);
    expect(window.location.href).toBe(before);
    expect(calls.map((c) => c.path + c.search).join(' ')).not.toContain('example.test');
    const stored = [
      ...Object.values({ ...localStorage }),
      ...Object.values({ ...sessionStorage }),
    ].join(' ');
    expect(stored).not.toContain('example.test');
  });

  it('EMAIL_ALREADY_EXISTS: the dialog stays open with the server message', async () => {
    server.use(
      http.post(api('/users'), () => HttpResponse.json(fixtures.emailExists, { status: 409 })),
    );
    renderPage();
    await screen.findByTestId('users-table');
    const dialog = fillInvite();
    expect((await within(dialog).findByRole('alert')).textContent).toBe(
      'This email already exists.',
    );
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.queryAllByTestId('user-row')).toHaveLength(3);
  });

  it('503 (decision #22): no automatic retry; says the user was added, refreshes the list', async () => {
    let posts = 0;
    let gets = 0;
    server.use(
      http.post(api('/users'), () => {
        posts++;
        return unavailableResponse();
      }),
      http.get(api('/users'), () => {
        gets++;
        const added = {
          ...invited,
          id: '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e73',
          email: NEW.email,
          displayName: NEW.displayName,
        };
        return HttpResponse.json(
          gets === 1
            ? fixtures.userList
            : { ...fixtures.userList, items: [...fixtures.userList.items, added], total: 4 },
        );
      }),
    );
    const sleep = vi.fn(async () => {});
    renderPage(asAdmin, 'vi', sleep);
    await screen.findByTestId('users-table');
    fireEvent.click(screen.getByTestId('invite-user'));
    const dialog = screen.getByRole('dialog', { name: 'Mời một người dùng' });
    fireEvent.change(within(dialog).getByLabelText('Địa chỉ email'), {
      target: { value: NEW.email },
    });
    fireEvent.change(within(dialog).getByLabelText('Họ tên'), {
      target: { value: NEW.displayName },
    });
    fireEvent.click(within(dialog).getByTestId('invite-submit'));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Đã thêm người dùng nhưng không gửi được email mời. Họ có thể yêu cầu liên kết đăng nhập ở trang đăng nhập.',
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(statusOf(NEW.email)).toBe('invited'));
    expect(posts).toBe(1);
    expect(sleep).not.toHaveBeenCalled();
    expect(gets).toBe(2);
    expect(screen.getByRole('alert').textContent).toContain('Đã thêm người dùng');
  });

  it('Cancel closes the dialog without a call', async () => {
    renderPage();
    await screen.findByTestId('users-table');
    fireEvent.click(screen.getByTestId('invite-user'));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(writes()).toEqual([]);
  });
});

describe('change role and status (FE-003 AC1, INT-003.4)', () => {
  it('a role change sends updateUser with the version and shows the saved role', async () => {
    renderPage();
    await screen.findByTestId('users-table');
    fireEvent.change(within(row(recruiter.email)).getByTestId('user-role-select'), {
      target: { value: 'ADMIN' },
    });
    await waitFor(() => expect(roleOf(recruiter.email)).toBe('ADMIN'));
    expect(writes()).toEqual([
      {
        method: 'PATCH',
        path: `/api/v1/users/${recruiter.id}`,
        search: '',
        body: { version: recruiter.version, role: 'ADMIN' },
      },
    ]);
    expect(screen.getByRole('status').textContent).toBe(`Saved changes for ${recruiter.email}.`);
  });

  it('deactivate sends status=deactivated; the row then offers Reactivate', async () => {
    renderPage();
    await screen.findByTestId('users-table');
    fireEvent.click(within(row(invited.email)).getByTestId('user-deactivate'));
    await waitFor(() => expect(statusOf(invited.email)).toBe('deactivated'));
    expect(writes().map((c) => c.body)).toEqual([
      { version: invited.version, status: 'deactivated' },
    ]);
    fireEvent.click(within(row(invited.email)).getByTestId('user-reactivate'));
    await waitFor(() => expect(statusOf(invited.email)).toBe('active'));
    // The second change is based on the version the server returned for the first.
    expect(writes().map((c) => c.body)).toEqual([
      { version: invited.version, status: 'deactivated' },
      { version: invited.version + 1, status: 'active' },
    ]);
  });

  it('disables every row control while a change is being saved', async () => {
    let release: () => void = () => {};
    server.use(
      http.patch(api('/users/:userId'), async () => {
        await new Promise<void>((r) => (release = r));
        return HttpResponse.json({ ...recruiter, status: 'deactivated', version: 2 });
      }),
    );
    renderPage();
    await screen.findByTestId('users-table');
    fireEvent.click(within(row(recruiter.email)).getByTestId('user-deactivate'));
    await waitFor(() =>
      expect(
        (within(row(admin.email)).getByTestId('user-role-select') as HTMLSelectElement).disabled,
      ).toBe(true),
    );
    expect(within(row(recruiter.email)).getByTestId('user-deactivate').textContent).toBe('Saving…');
    release();
    await waitFor(() => expect(statusOf(recruiter.email)).toBe('deactivated'));
    expect(writes()).toHaveLength(1);
  });

  it('503: banner, one retry after Retry-After, then saved', async () => {
    let n = 0;
    server.use(
      http.patch(api('/users/:userId'), () =>
        ++n === 1
          ? unavailableResponse('2')
          : HttpResponse.json({ ...recruiter, role: 'ADMIN', version: 2 }),
      ),
    );
    const sleep = vi.fn(async () => {});
    renderPage(asAdmin, 'en', sleep);
    await screen.findByTestId('users-table');
    fireEvent.change(within(row(recruiter.email)).getByTestId('user-role-select'), {
      target: { value: 'ADMIN' },
    });
    await waitFor(() => expect(roleOf(recruiter.email)).toBe('ADMIN'));
    expect(sleep).toHaveBeenCalledExactlyOnceWith(2);
    expect(n).toBe(2);
  });

  it('VERSION_CONFLICT: the message and a reload of the list', async () => {
    server.use(
      http.patch(api('/users/:userId'), () =>
        HttpResponse.json(
          {
            code: 'VERSION_CONFLICT',
            message_vi: 'Dữ liệu đã được người khác thay đổi.',
            message_en: 'Someone else changed this.',
            details: {
              current: {
                version: 2,
                updatedAt: '2027-01-15T03:00:00Z',
                updatedBy: { id: admin.id, displayName: admin.displayName },
              },
            },
          },
          { status: 409 },
        ),
      ),
    );
    renderPage();
    await screen.findByTestId('users-table');
    fireEvent.click(within(row(recruiter.email)).getByTestId('user-deactivate'));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Someone else changed this.');
    fireEvent.click(within(alert).getByRole('button', { name: 'Reload the list' }));
    await screen.findByTestId('users-table');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(calls.filter((c) => c.method === 'GET')).toHaveLength(2);
  });

  it('an Admin who demotes themselves loses the page and the menu item at once', async () => {
    renderPage();
    await screen.findByTestId('users-table');
    fireEvent.change(within(row(admin.email)).getByTestId('user-role-select'), {
      target: { value: 'RECRUITER' },
    });
    expect(await screen.findByRole('heading', { name: 'Access denied' })).toBeTruthy();
    expect(document.querySelector('nav a[href="/admin/users"]')).toBeNull();
  });
});

describe('last Admin (FE-003 AC3, INT-003.4x, BE-001 AC4)', () => {
  const lastAdmin = () =>
    server.use(
      http.patch(api('/users/:userId'), () =>
        HttpResponse.json(fixtures.lastAdmin, { status: 409 }),
      ),
    );

  it('demoting the last Admin shows the server message and keeps the role', async () => {
    lastAdmin();
    renderPage(asAdmin, 'vi');
    await screen.findByTestId('users-table');
    fireEvent.change(within(row(admin.email)).getByTestId('user-role-select'), {
      target: { value: 'RECRUITER' },
    });
    expect((await screen.findByRole('alert')).textContent).toBe(fixtures.lastAdmin.message_vi);
    expect(roleOf(admin.email)).toBe('ADMIN');
    expect(
      (within(row(admin.email)).getByTestId('user-role-select') as HTMLSelectElement).value,
    ).toBe('ADMIN');
    // Still an Admin: the page stays.
    expect(screen.getByTestId('users-table')).toBeTruthy();
  });

  it('deactivating the last Admin shows the message in English and keeps the status', async () => {
    lastAdmin();
    renderPage();
    await screen.findByTestId('users-table');
    fireEvent.click(within(row(admin.email)).getByTestId('user-deactivate'));
    expect((await screen.findByRole('alert')).textContent).toBe(fixtures.lastAdmin.message_en);
    expect(statusOf(admin.email)).toBe('active');
  });
});

describe('Recruiters (FE-003 AC2, BR-002)', () => {
  it('direct URL shows permission-denied and makes no users call', async () => {
    renderPage(asRecruiter);
    expect(screen.getByRole('heading', { name: 'Access denied' })).toBeTruthy();
    expect(screen.getByText('You do not have permission to view this page.')).toBeTruthy();
    expect(screen.queryByTestId('users-table')).toBeNull();
    expect(screen.queryByTestId('invite-user')).toBeNull();
    await new Promise((r) => setTimeout(r, 20));
    expect(calls).toEqual([]);
  });

  it('the menu item is shown to Admins only', () => {
    const { unmount } = render(
      <AppShell session={asRecruiter} initialLocale="en">
        <p>x</p>
      </AppShell>,
    );
    expect(document.querySelector('nav a[href="/admin/users"]')).toBeNull();
    expect(screen.getByRole('link', { name: 'Home' })).toBeTruthy();
    unmount();
    render(
      <AppShell session={asAdmin} initialLocale="en">
        <p>x</p>
      </AppShell>,
    );
    expect(screen.getByRole('link', { name: 'Users' }).getAttribute('href')).toBe('/admin/users');
  });

  it('signed out, the menu has no Users item', () => {
    render(
      <AppShell session={{ status: 'signedOut' }} initialLocale="en">
        <p>x</p>
      </AppShell>,
    );
    expect(document.querySelector('nav a[href="/admin/users"]')).toBeNull();
  });
});
