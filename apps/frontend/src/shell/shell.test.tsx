// T-007 app shell: header with language and sign-out slots on every page (FE-002 AC4), navigation,
// main landmark; sign-out calls `signOut` (INT-002.1) then goes to the sign-in page.
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw/http';
import { server } from '@/mocks/server';
import { api, fixtures, unavailableResponse } from '@/mocks/handlers';
import { AppShell, SignOutButton } from './AppShell';
import { LocaleProvider } from '@/i18n';

const signedIn = { status: 'signedIn', session: fixtures.session } as const;

describe('shell layout', () => {
  it('renders header, sign-out, language switch, navigation and main content', () => {
    render(
      <AppShell session={signedIn}>
        <p>page body</p>
      </AppShell>,
    );
    expect(screen.getByRole('banner').textContent).toContain('TA Talent Hub');
    expect(screen.getByRole('button', { name: 'Đăng xuất' })).toBeTruthy();
    expect(screen.getByRole('combobox', { name: 'Ngôn ngữ' })).toBeTruthy();
    const nav = screen.getByRole('navigation', { name: 'Điều hướng chính' });
    expect(nav.querySelectorAll('a').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByRole('main').textContent).toBe('page body');
  });

  it('switches the shell text to English without a reload (and saves it, INT-011.1)', async () => {
    const saved: string[] = [];
    server.events.on('request:end', ({ request }) => {
      if (new URL(request.url).pathname === '/api/v1/me/preferences') saved.push(request.method);
    });
    render(
      <AppShell session={signedIn}>
        <p>x</p>
      </AppShell>,
    );
    fireEvent.change(screen.getByRole('combobox', { name: 'Ngôn ngữ' }), {
      target: { value: 'en' },
    });
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeTruthy();
    expect(screen.getByRole('navigation', { name: 'Main navigation' })).toBeTruthy();
    // Signed in: the switch is saved on the account (no request may leak into the next test).
    await waitFor(() => expect(saved).toEqual(['PATCH']));
    server.events.removeAllListeners();
  });
});

describe('shell sign-out (INT-002.1)', () => {
  const renderButton = (onSignedOut: () => void) =>
    render(
      <LocaleProvider initialLocale="en">
        <SignOutButton onSignedOut={onSignedOut} />
      </LocaleProvider>,
    );

  it('calls DELETE /api/v1/auth/sessions/current once and then leaves', async () => {
    const calls: string[] = [];
    server.events.on('request:start', ({ request }) => {
      calls.push(`${request.method} ${new URL(request.url).pathname}`);
    });
    const onSignedOut = vi.fn();
    renderButton(onSignedOut);
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(onSignedOut).toHaveBeenCalledOnce());
    expect(calls).toEqual(['DELETE /api/v1/auth/sessions/current']);
    server.events.removeAllListeners();
  });

  it('stays and shows the error when the backend is unavailable', async () => {
    server.use(http.delete(api('/auth/sessions/current'), () => unavailableResponse()));
    const onSignedOut = vi.fn();
    renderButton(onSignedOut);
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(onSignedOut).not.toHaveBeenCalled();
  });

  it('treats a 401 (session already gone) as signed out', async () => {
    server.use(
      http.delete(api('/auth/sessions/current'), () =>
        HttpResponse.json(fixtures.unauthenticated, { status: 401 }),
      ),
    );
    const onSignedOut = vi.fn();
    renderButton(onSignedOut);
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(onSignedOut).toHaveBeenCalled());
  });
});
