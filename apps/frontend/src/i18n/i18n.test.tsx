// T-012 / ADR-0016 spike: next-intl client-only, VI default, VI<->EN without reload, locale
// resolution (account -> localStorage -> vi); TC-020 catalogue check (frontend part).
import { afterEach, describe, expect, it, vi as vitestVi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { AppShell, ShellFrame } from '@/shell/AppShell';
import { SessionProvider } from '@/shell/session/session';
import { fixtures } from '@/mocks/handlers';
import { LOCALE_STORAGE_KEY, LocaleProvider, resolveLocale, useTranslations } from '@/i18n';
import { checkCatalogues } from '../../scripts/i18n-check.mjs';
import viMessages from '../../messages/vi.json';
import enMessages from '../../messages/en.json';

afterEach(() => {
  localStorage.clear();
  document.documentElement.lang = 'vi';
});

const signedIn = { status: 'signedIn', session: fixtures.session } as const;

function Probe() {
  const t = useTranslations('states');
  return <p data-testid="probe">{t('loading')}</p>;
}

describe('i18n locale resolution', () => {
  it('prefers the account language, then the stored choice, then vi', () => {
    expect(resolveLocale({ account: 'en', stored: 'vi' })).toBe('en');
    expect(resolveLocale({ account: null, stored: 'en' })).toBe('en');
    expect(resolveLocale({ stored: 'fr' })).toBe('vi');
    expect(resolveLocale({})).toBe('vi');
  });

  it('first visit with nothing stored shows Vietnamese (FE-001 AC1)', () => {
    render(
      <LocaleProvider>
        <Probe />
      </LocaleProvider>,
    );
    expect(screen.getByTestId('probe').textContent).toBe('Đang tải…');
    expect(document.documentElement.lang).toBe('vi');
  });

  it('applies a stored choice after mount', async () => {
    localStorage.setItem(LOCALE_STORAGE_KEY, 'en');
    render(
      <LocaleProvider>
        <Probe />
      </LocaleProvider>,
    );
    expect((await screen.findByText('Loading…')).dataset.testid).toBe('probe');
    expect(document.documentElement.lang).toBe('en');
  });

  it('the account language wins over the stored choice', async () => {
    localStorage.setItem(LOCALE_STORAGE_KEY, 'vi');
    render(
      <LocaleProvider accountLanguage="en">
        <Probe />
      </LocaleProvider>,
    );
    expect(await screen.findByText('Loading…')).toBeTruthy();
  });
});

describe('i18n switching', () => {
  it('switches VI -> EN -> VI in place, stores the choice and reports it', () => {
    const onLocaleChange = vitestVi.fn();
    const { container } = render(
      <SessionProvider initialState={signedIn} pathname="/">
        <LocaleProvider onLocaleChange={onLocaleChange}>
          <ShellFrame>
            <Probe />
          </ShellFrame>
        </LocaleProvider>
      </SessionProvider>,
    );
    const marker = container.firstChild;
    const select = screen.getByRole('combobox', { name: 'Ngôn ngữ' });
    act(() => {
      fireEvent.change(select, { target: { value: 'en' } });
    });
    expect(screen.getByTestId('probe').textContent).toBe('Loading…');
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeTruthy();
    expect(localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('en');
    expect(document.documentElement.lang).toBe('en');
    expect(onLocaleChange).toHaveBeenLastCalledWith('en');
    fireEvent.change(screen.getByRole('combobox', { name: 'Language' }), {
      target: { value: 'vi' },
    });
    expect(screen.getByTestId('probe').textContent).toBe('Đang tải…');
    // Same DOM tree: no reload, no remount of the shell.
    expect(container.firstChild).toBe(marker);
  });

  it('works when storage is blocked', () => {
    const spy = vitestVi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    render(
      <AppShell session={signedIn}>
        <Probe />
      </AppShell>,
    );
    fireEvent.change(screen.getByRole('combobox', { name: 'Ngôn ngữ' }), {
      target: { value: 'en' },
    });
    expect(screen.getByTestId('probe').textContent).toBe('Loading…');
    spy.mockRestore();
  });
});

describe('i18n catalogue check (TC-020, frontend catalogues)', () => {
  it('passes on the real catalogues', () => {
    expect(checkCatalogues(viMessages, enMessages)).toEqual([]);
  });
  it('fails on a missing key in either language', () => {
    const en = structuredClone(enMessages) as unknown as Record<string, Record<string, string>>;
    delete en.states!.retry;
    expect(checkCatalogues(viMessages, en)).toContain('missing in en: states.retry');
    expect(checkCatalogues(en, viMessages)).toContain('missing in vi: states.retry');
  });
  it('fails on empty, untranslated, non-NFC, ASCII-only VI and placeholder mismatch', () => {
    const problems = checkCatalogues(
      {
        a: {
          empty: '',
          same: 'Sign out',
          nfd: 'Đăng xuất'.normalize('NFD'),
          ascii: 'Dang xuat',
          ph: 'Xin chào {name}',
        },
      },
      {
        a: { empty: 'x', same: 'Sign out', nfd: 'Sign out', ascii: 'Sign out', ph: 'Hello {user}' },
      },
      { sameInBoth: new Set() },
    );
    expect(problems).toEqual(
      expect.arrayContaining([
        'vi.a.empty: empty',
        'a.same: same text in vi and en (untranslated?)',
        'vi.a.nfd: not NFC',
        'vi.a.ascii: no Vietnamese diacritics',
        'a.ph: placeholders differ',
      ]),
    );
  });
});
