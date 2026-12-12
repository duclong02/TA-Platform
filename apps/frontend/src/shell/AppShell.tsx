'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { LocaleProvider, useLocale, useSetLocale, useTranslations, type Locale } from '@/i18n';
import { apiClient, redirectToSignIn } from './api/client';
import { ErrorState } from '@/states';
import { HEALTH_PATH, HOME_PATH } from './routes';
import type { ApiFailure } from './api/failure';
import { runOnce } from './api/useApiQuery';

const NAV_ITEMS = [
  { href: HOME_PATH, key: 'home' },
  { href: HEALTH_PATH, key: 'health' },
] as const;

export function Nav() {
  const t = useTranslations('nav');
  const pathname = usePathname();
  return (
    <nav aria-label={t('label')} className="app-nav">
      <ul>
        {NAV_ITEMS.map((item) => (
          <li key={item.href}>
            <Link href={item.href} aria-current={pathname === item.href ? 'page' : undefined}>
              {t(item.key)}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** Header slot for the language choice (FE-001); T-012 wires locale resolution and storage. */
export function LanguageSwitch() {
  const t = useTranslations('header');
  const locale = useLocale();
  const setLocale = useSetLocale();
  return (
    <label className="language-switch">
      <span>{t('language')}</span>
      <select value={locale} onChange={(e) => setLocale(e.target.value as Locale)}>
        <option value="vi">{t('languageVi')}</option>
        <option value="en">{t('languageEn')}</option>
      </select>
    </label>
  );
}

/** FE-002 AC4: sign-out on every page (INT-002.1 `signOut`, then the sign-in page). */
export function SignOutButton({ onSignedOut = redirectToSignIn }: { onSignedOut?: () => void }) {
  const t = useTranslations('header');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<ApiFailure>();
  async function signOut() {
    setBusy(true);
    setFailure(undefined);
    const outcome = await runOnce(() => apiClient().DELETE('/auth/sessions/current'));
    setBusy(false);
    // 401: the session was already gone; the client middleware moves to sign-in as well.
    if (outcome.ok || (outcome.failure.kind === 'http' && outcome.failure.status === 401)) {
      onSignedOut();
    } else {
      setFailure(outcome.failure);
    }
  }
  return (
    <div className="sign-out">
      <button type="button" onClick={signOut} disabled={busy}>
        {busy ? t('signingOut') : t('signOut')}
      </button>
      {failure && <ErrorState failure={failure} />}
    </div>
  );
}

export function Header() {
  const t = useTranslations('app');
  return (
    <header className="app-header">
      <Link href={HOME_PATH} className="app-name">
        {t('name')}
      </Link>
      <div className="app-header-actions">
        <LanguageSwitch />
        <SignOutButton />
      </div>
    </header>
  );
}

function SkipLink() {
  const t = useTranslations('app');
  return (
    <a href="#main" className="skip-link">
      {t('skipToContent')}
    </a>
  );
}

/** Skip link, header, navigation and main landmark; needs a LocaleProvider above it. */
export function ShellFrame({ children }: { children: ReactNode }) {
  return (
    <>
      <SkipLink />
      <Header />
      <div className="app-body">
        <Nav />
        <main id="main" className="app-main">
          {children}
        </main>
      </div>
    </>
  );
}

export function AppShell({
  children,
  initialLocale,
}: {
  children: ReactNode;
  initialLocale?: Locale;
}) {
  return (
    <LocaleProvider initialLocale={initialLocale}>
      <ShellFrame>{children}</ShellFrame>
    </LocaleProvider>
  );
}
