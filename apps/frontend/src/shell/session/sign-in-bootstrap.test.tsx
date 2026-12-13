// T-018 session bootstrap (INT-012.1 / .1x, TC-129 frontend part, FE-002 AC4, FE-001 account
// language): `getCurrentSession` once per app load, 401 -> sign-in on protected pages only, the
// sign-in pages make no call, failures and 503 are shown, sign-out only with a session.
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw/http';
import type { ReactNode } from 'react';
import { server } from '@/mocks/server';
import { api, fixtures, unavailableResponse } from '@/mocks/handlers';
import { SessionLocale, ShellFrame } from '../AppShell';
import { SessionProvider } from './session';

function countSessionCalls() {
  const calls: string[] = [];
  server.events.on('request:start', ({ request }) => {
    calls.push(`${request.method} ${new URL(request.url).pathname}`);
  });
  return () => calls.filter((c) => c === 'GET /api/v1/auth/sessions/current').length;
}

function Shell({
  pathname,
  onSignedOut = () => {},
  sleep,
  children = <p>page body</p>,
}: {
  pathname: string;
  onSignedOut?: () => void;
  sleep?: (s: number) => Promise<void>;
  children?: ReactNode;
}) {
  return (
    <SessionProvider pathname={pathname} onSignedOut={onSignedOut} sleep={sleep}>
      <SessionLocale>
        <ShellFrame>{children}</ShellFrame>
      </SessionLocale>
    </SessionProvider>
  );
}

const unauthenticated = () =>
  server.use(
    http.get(api('/auth/sessions/current'), () =>
      HttpResponse.json(fixtures.unauthenticated, { status: 401 }),
    ),
  );

describe('session bootstrap (INT-012.1)', () => {
  it('a protected page loads the session once, then shows the page, its menu and sign-out', async () => {
    const sessionCalls = countSessionCalls();
    const { rerender } = render(<Shell pathname="/" />);
    expect(screen.queryByText('page body')).toBeNull(); // not before the session is known
    expect(screen.getByRole('status')).toBeTruthy();
    expect(await screen.findByText('page body')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Đăng xuất' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Trang chủ' })).toBeTruthy();
    // Client-side route changes reuse the answer (contract: once per app load).
    rerender(<Shell pathname="/health" />);
    rerender(<Shell pathname="/" />);
    await screen.findByText('page body');
    expect(sessionCalls()).toBe(1);
    server.events.removeAllListeners();
  });

  it('uses the account language (FE-001 AC1: the choice follows the user)', async () => {
    server.use(
      http.get(api('/auth/sessions/current'), () =>
        HttpResponse.json({
          ...fixtures.session,
          user: { ...fixtures.session.user, language: 'en' as const },
        }),
      ),
    );
    render(<Shell pathname="/" />);
    expect(await screen.findByRole('button', { name: 'Sign out' })).toBeTruthy();
  });
});

describe('no session (INT-012.1x)', () => {
  it('a protected page goes to sign-in, shows no page data and no error', async () => {
    unauthenticated();
    const onSignedOut = vi.fn();
    render(<Shell pathname="/" onSignedOut={onSignedOut} />);
    await waitFor(() => expect(onSignedOut).toHaveBeenCalledOnce());
    expect(screen.queryByText('page body')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Đăng xuất' })).toBeNull();
  });

  it('a public page (health) stays open, with only the pages that need no session', async () => {
    unauthenticated();
    const sessionCalls = countSessionCalls();
    const onSignedOut = vi.fn();
    render(<Shell pathname="/health" onSignedOut={onSignedOut} />);
    expect(screen.getByText('page body')).toBeTruthy();
    await waitFor(() => expect(sessionCalls()).toBe(1));
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Trang chủ' })).toBeNull());
    expect(screen.getByRole('link', { name: 'Tình trạng hệ thống' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Đăng xuất' })).toBeNull();
    expect(onSignedOut).not.toHaveBeenCalled();
    server.events.removeAllListeners();
  });

  it('the sign-in pages make no session call; moving to a protected page then checks once', async () => {
    unauthenticated();
    const sessionCalls = countSessionCalls();
    const onSignedOut = vi.fn();
    const { rerender } = render(<Shell pathname="/sign-in" onSignedOut={onSignedOut} />);
    rerender(<Shell pathname="/sign-in/confirm" onSignedOut={onSignedOut} />);
    rerender(<Shell pathname="/health" onSignedOut={onSignedOut} />);
    expect(screen.getByText('page body')).toBeTruthy();
    await new Promise((r) => setTimeout(r, 20));
    expect(sessionCalls()).toBe(0);
    rerender(<Shell pathname="/" onSignedOut={onSignedOut} />);
    await waitFor(() => expect(onSignedOut).toHaveBeenCalledOnce());
    expect(sessionCalls()).toBe(1);
    server.events.removeAllListeners();
  });
});

describe('session check failures', () => {
  it('another error hides the page and offers Try again, which checks again', async () => {
    let n = 0;
    server.use(
      http.get(api('/auth/sessions/current'), () =>
        ++n === 1
          ? HttpResponse.json(
              { code: 'INTERNAL', message_vi: 'Lỗi hệ thống.', message_en: 'System error.' },
              { status: 500 },
            )
          : HttpResponse.json(fixtures.session),
      ),
    );
    const onSignedOut = vi.fn();
    render(<Shell pathname="/" onSignedOut={onSignedOut} />);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Không kiểm tra được phiên đăng nhập' }),
    ).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('Lỗi hệ thống.');
    expect(screen.queryByText('page body')).toBeNull();
    // The menu still offers the health page (it needs no session).
    expect(screen.getByRole('link', { name: 'Tình trạng hệ thống' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }));
    expect(await screen.findByText('page body')).toBeTruthy();
    expect(n).toBe(2);
    expect(onSignedOut).not.toHaveBeenCalled();
  });

  it('503: banner, one retry after Retry-After (FE-020 AC7)', async () => {
    let n = 0;
    server.use(
      http.get(api('/auth/sessions/current'), () =>
        ++n === 1 ? unavailableResponse('7') : HttpResponse.json(fixtures.session),
      ),
    );
    let release: () => void = () => {};
    const sleep = vi.fn(() => new Promise<void>((r) => (release = r)));
    render(<Shell pathname="/" sleep={sleep} />);
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Dịch vụ tạm thời không khả dụng',
    );
    expect(sleep).toHaveBeenCalledExactlyOnceWith(7);
    release();
    expect(await screen.findByText('page body')).toBeTruthy();
    expect(n).toBe(2);
  });
});
