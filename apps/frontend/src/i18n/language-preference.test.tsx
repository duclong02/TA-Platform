// T-020 frontend part (FE-001 AC1, BR-005, INT-011.1; TC-021 unit part): the header language switch
// applies at once, is kept in the browser, and when signed in is saved on the account with exactly
// one `updateMyPreferences` call per change; the account language wins on sign-in (other devices).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw/http';
import { server } from '@/mocks/server';
import { api, fixtures, unavailableResponse } from '@/mocks/handlers';
import { AppShell } from '@/shell/AppShell';
import { useSession, type SessionState } from '@/shell/session/session';
import { LOCALE_STORAGE_KEY } from '@/i18n';

let calls: { method: string; path: string; body?: unknown }[] = [];

beforeEach(() => {
  localStorage.clear();
  calls = [];
  server.events.on('request:start', async ({ request }) => {
    const body = request.method === 'PATCH' ? await request.clone().json() : undefined;
    calls.push({ method: request.method, path: new URL(request.url).pathname, body });
  });
});
afterEach(() => {
  server.events.removeAllListeners();
  localStorage.clear();
});

const signedIn = (language: 'vi' | 'en' = 'vi'): SessionState => ({
  status: 'signedIn',
  session: { ...fixtures.session, user: { ...fixtures.session.user, language } },
});

function SessionLanguage() {
  const { state } = useSession();
  return (
    <p data-testid="session-language">
      {state.status === 'signedIn' ? state.session.user.language : 'none'}
    </p>
  );
}

function renderShell(session: SessionState) {
  return render(
    <AppShell session={session}>
      <SessionLanguage />
    </AppShell>,
  );
}

const switchTo = (value: 'vi' | 'en') => {
  const select = screen.getByRole('combobox', { name: /Ngôn ngữ|Language/ });
  fireEvent.change(select, { target: { value } });
};
const preferenceCalls = () => calls.filter((c) => c.path === '/api/v1/me/preferences');

describe('language switch when signed in (INT-011.1)', () => {
  it('applies at once and sends updateMyPreferences exactly once', async () => {
    renderShell(signedIn('vi'));
    await waitFor(() => expect(document.documentElement.lang).toBe('vi'));
    switchTo('en');
    // At once, before the answer.
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeTruthy();
    expect(localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('en');
    await waitFor(() => expect(screen.getByTestId('session-language').textContent).toBe('en'));
    expect(preferenceCalls()).toEqual([
      { method: 'PATCH', path: '/api/v1/me/preferences', body: { language: 'en' } },
    ]);
    expect(document.documentElement.lang).toBe('en');
    await new Promise((r) => setTimeout(r, 20));
    expect(preferenceCalls()).toHaveLength(1);
  });

  it('one call per change: there and back again makes two calls', async () => {
    renderShell(signedIn('vi'));
    switchTo('en');
    await waitFor(() => expect(screen.getByTestId('session-language').textContent).toBe('en'));
    switchTo('vi');
    await waitFor(() => expect(screen.getByTestId('session-language').textContent).toBe('vi'));
    expect(preferenceCalls().map((c) => c.body)).toEqual([{ language: 'en' }, { language: 'vi' }]);
    expect(screen.getByRole('button', { name: 'Đăng xuất' })).toBeTruthy();
  });

  it('a failed save is not retried and the choice still applies here', async () => {
    server.use(http.patch(api('/me/preferences'), () => unavailableResponse()));
    renderShell(signedIn('vi'));
    switchTo('en');
    await waitFor(() => expect(preferenceCalls()).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 30));
    expect(preferenceCalls()).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeTruthy();
    expect(screen.getByTestId('session-language').textContent).toBe('vi');
  });

  it('an answer for an older switch does not undo a newer one', async () => {
    const releases: (() => void)[] = [];
    server.use(
      http.patch(api('/me/preferences'), async ({ request }) => {
        const { language } = (await request.json()) as { language: 'vi' | 'en' };
        await new Promise<void>((r) => releases.push(r));
        return HttpResponse.json({
          ...fixtures.session,
          user: { ...fixtures.session.user, language },
        });
      }),
    );
    renderShell(signedIn('vi'));
    switchTo('en');
    switchTo('vi');
    await waitFor(() => expect(releases).toHaveLength(2));
    releases[1]!();
    await waitFor(() => expect(screen.getByTestId('session-language').textContent).toBe('vi'));
    releases[0]!();
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.getByTestId('session-language').textContent).toBe('vi');
    expect(document.documentElement.lang).toBe('vi');
  });

  it('a switch made the moment the previous answer lands is not undone, even if its save fails', async () => {
    let patches = 0;
    server.use(
      http.patch(api('/me/preferences'), async ({ request }) => {
        patches += 1;
        if (patches > 1) return unavailableResponse();
        const { language } = (await request.json()) as { language: 'vi' | 'en' };
        return HttpResponse.json({
          ...fixtures.session,
          user: { ...fixtures.session.user, language },
        });
      }),
    );
    renderShell(signedIn('vi'));
    const sessionLanguage = screen.getByTestId('session-language');
    // Switch back in the same task in which the answer to the first switch is committed (before
    // passive effects run): this was the race behind the flaky "there and back again" test.
    let switchedBack = false;
    const observer = new MutationObserver(() => {
      if (!switchedBack && sessionLanguage.textContent === 'en') {
        switchedBack = true;
        switchTo('vi');
      }
    });
    observer.observe(sessionLanguage, { childList: true, characterData: true, subtree: true });
    switchTo('en');
    await waitFor(() => expect(preferenceCalls()).toHaveLength(2));
    observer.disconnect();
    await new Promise((r) => setTimeout(r, 30));
    expect(switchedBack).toBe(true);
    expect(document.documentElement.lang).toBe('vi');
    expect(screen.getByRole('button', { name: 'Đăng xuất' })).toBeTruthy();
    expect(localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('vi');
  });
});

describe('signed out and other devices (FE-001 AC1)', () => {
  it('signed out: no call; the choice is kept in this browser', async () => {
    renderShell({ status: 'signedOut' });
    switchTo('en');
    expect(localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('en');
    await new Promise((r) => setTimeout(r, 20));
    expect(preferenceCalls()).toEqual([]);
  });

  it('on sign-in the account language wins over this browser’s stored choice', async () => {
    localStorage.setItem(LOCALE_STORAGE_KEY, 'vi');
    renderShell(signedIn('en'));
    await waitFor(() => expect(document.documentElement.lang).toBe('en'));
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeTruthy();
    expect(preferenceCalls()).toEqual([]);
  });
});
