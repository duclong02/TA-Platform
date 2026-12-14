// T-018 confirm page (INT-001.4/.5/.5x, FE-002 AC2/AC3; TC-015 frontend part): the token is read
// from `#t=` and removed from the address bar and history at once; the link is used only when
// "Sign in" is pressed; LINK_INVALID shows an error and "send a new link".
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { http, HttpResponse } from 'msw/http';
import { server } from '@/mocks/server';
import { api, fixtures, unavailableResponse } from '@/mocks/handlers';
import { LocaleProvider } from '@/i18n';
import { RETURN_TO_STORAGE_KEY } from '@/shell/routes';
import { SessionProvider, useSession } from '@/shell/session/session';
import { ConfirmSignInView } from './ConfirmSignInView';
import { takeTokenFromLocation, tokenFromHash } from './token';

const nav = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: nav.replace, push: vi.fn() }),
  usePathname: () => '/sign-in/confirm',
}));

// Built at run time: a synthetic value of the contract's length (no secret-looking literal).
const TOKEN = 'synthetic-e2e-token-'.padEnd(43, 'x');

function openLink(hash: string) {
  window.history.replaceState(null, '', `/sign-in/confirm${hash}`);
}

function SessionProbe() {
  const { state } = useSession();
  return <output data-testid="session">{state.status}</output>;
}

function renderView(sleep?: (s: number) => Promise<void>) {
  return render(
    <StrictMode>
      <SessionProvider pathname="/sign-in/confirm" onSignedOut={() => {}}>
        <LocaleProvider initialLocale="en">
          <ConfirmSignInView sleep={sleep} />
          <SessionProbe />
        </LocaleProvider>
      </SessionProvider>
    </StrictMode>,
  );
}

function recordCalls() {
  const calls: string[] = [];
  server.events.on('request:start', ({ request }) => {
    calls.push(`${request.method} ${new URL(request.url).pathname}`);
  });
  return calls;
}

beforeEach(() => nav.replace.mockReset());
afterEach(() => {
  server.events.removeAllListeners();
  localStorage.clear();
  window.history.replaceState(null, '', '/');
});

describe('confirm page: opening the link (FE-002 AC2)', () => {
  it('shows a Sign in button and makes no API call until it is pressed', async () => {
    const calls = recordCalls();
    openLink(`#t=${TOKEN}`);
    renderView();
    const button = await screen.findByRole('button', { name: 'Sign in' });
    // E2E selector contract (tests/e2e/src/ui.ts): the confirm button's test id.
    expect(screen.getByTestId('confirm-sign-in')).toBe(button);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    await new Promise((r) => setTimeout(r, 20));
    expect(calls).toEqual([]); // neither confirmSignInLink nor getCurrentSession
  });

  it('removes the token from the address bar and the history entry when the page reads it', async () => {
    openLink(`#t=${TOKEN}`);
    const historyLength = window.history.length;
    renderView();
    await screen.findByRole('button', { name: 'Sign in' });
    expect(window.location.hash).toBe('');
    expect(window.location.href).not.toContain(TOKEN);
    expect(window.location.pathname).toBe('/sign-in/confirm');
    expect(window.history.length).toBe(historyLength); // replaced, not pushed
  });
});

describe('confirm page: pressing Sign in (INT-001.5)', () => {
  it('posts the token once, signs in with the answer and replaces the page with home', async () => {
    const bodies: unknown[] = [];
    const calls = recordCalls();
    server.use(
      http.post(api('/auth/sessions'), async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json(fixtures.session);
      }),
    );
    openLink(`#t=${TOKEN}`);
    renderView();
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(nav.replace).toHaveBeenCalledExactlyOnceWith('/'));
    expect(bodies).toEqual([{ token: TOKEN }]);
    expect(calls).toEqual(['POST /api/v1/auth/sessions']);
    expect(screen.getByTestId('session').textContent).toBe('signedIn');
    expect(window.location.href).not.toContain(TOKEN);
  });

  it('returns to the page kept before sign-in (TC-129 deep link), once', async () => {
    const id = '3f0c1d2e-4b5a-4c6d-8e7f-a1b2c3d4e5f6';
    localStorage.setItem(RETURN_TO_STORAGE_KEY, `/talents/view?id=${id}`);
    openLink(`#t=${TOKEN}`);
    renderView();
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in' }));
    await waitFor(() =>
      expect(nav.replace).toHaveBeenCalledExactlyOnceWith(`/talents/view?id=${id}`),
    );
    expect(localStorage.getItem(RETURN_TO_STORAGE_KEY)).toBeNull();
  });

  it('503: banner, one retry after Retry-After, then signed in', async () => {
    let n = 0;
    server.use(
      http.post(api('/auth/sessions'), () =>
        ++n === 1 ? unavailableResponse('2') : HttpResponse.json(fixtures.session),
      ),
    );
    const sleep = vi.fn(async () => {});
    openLink(`#t=${TOKEN}`);
    renderView(sleep);
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith('/'));
    expect(sleep).toHaveBeenCalledExactlyOnceWith(2);
    expect(n).toBe(2);
  });

  it('a network failure keeps the button so the user can try again', async () => {
    let n = 0;
    server.use(
      http.post(api('/auth/sessions'), () =>
        ++n === 1 ? HttpResponse.error() : HttpResponse.json(fixtures.session),
      ),
    );
    openLink(`#t=${TOKEN}`);
    renderView();
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith('/'));
    expect(n).toBe(2);
  });
});

describe('confirm page: unusable link (FE-002 AC3, INT-001.5x)', () => {
  it('401 LINK_INVALID shows the error and "Send a new link" back to the email step', async () => {
    server.use(
      http.post(api('/auth/sessions'), () =>
        HttpResponse.json(fixtures.linkInvalid, { status: 401 }),
      ),
    );
    openLink(`#t=${TOKEN}`);
    renderView();
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in' }));
    expect((await screen.findByTestId('link-invalid')).textContent).toBe(
      fixtures.linkInvalid.message_en,
    );
    const link = screen.getByRole('link', { name: 'Send a new link' });
    expect(screen.getByTestId('request-new-link')).toBe(link);
    expect(link.getAttribute('href')).toBe('/sign-in');
    expect(screen.queryByRole('button', { name: 'Sign in' })).toBeNull();
    expect(nav.replace).not.toHaveBeenCalled();
    expect(screen.getByTestId('session').textContent).toBe('unchecked');
  });

  it.each([
    ['no fragment', ''],
    ['no token', '#x=1'],
    ['a token that is too short', '#t=short'],
  ])('a link with %s shows the same error without calling the API', async (_name, hash) => {
    const calls = recordCalls();
    openLink(hash);
    renderView();
    expect(await screen.findByTestId('link-invalid')).toBeTruthy();
    expect(screen.getByTestId('request-new-link')).toBe(
      screen.getByRole('link', { name: 'Send a new link' }),
    );
    expect(calls).toEqual([]);
    expect(window.location.hash).toBe('');
  });
});

describe('sign-in link token helpers', () => {
  it('accepts only the contract length (32..128)', () => {
    expect(tokenFromHash(`#t=${TOKEN}`)).toBe(TOKEN);
    expect(tokenFromHash(`#t=${'a'.repeat(31)}`)).toBeUndefined();
    expect(tokenFromHash(`#t=${'a'.repeat(129)}`)).toBeUndefined();
    expect(tokenFromHash('')).toBeUndefined();
  });
  it('replaces the history entry with the path and query, without the fragment', () => {
    const replaceState = vi.fn();
    const out = takeTokenFromLocation(
      { hash: `#t=${TOKEN}`, pathname: '/sign-in/confirm', search: '' },
      { replaceState, state: { k: 1 } },
    );
    expect(out.token).toBe(TOKEN);
    expect(replaceState).toHaveBeenCalledExactlyOnceWith({ k: 1 }, '', '/sign-in/confirm');
  });
});
