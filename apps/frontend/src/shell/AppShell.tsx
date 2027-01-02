'use client';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  LocaleProvider,
  useLocale,
  useSetLocale,
  useTerms,
  useTranslations,
  type Locale,
} from '@/i18n';
import { apiClient, redirectToSignIn } from './api/client';
import { ErrorState, Loading, ServiceUnavailableBanner, useFailureMessage } from '@/states';
import {
  ADMIN_LISTS_PATH,
  ADMIN_POSITIONS_PATH,
  ADMIN_USAGE_PATH,
  ADMIN_USERS_PATH,
  HEALTH_PATH,
  HOME_PATH,
  TALENTS_PATH,
  UPLOAD_PATH,
  REVIEW_PATH,
  FAILED_PATH,
  routeAccess,
} from './routes';
import type { ApiFailure } from './api/failure';
import { AppLink } from './AppLink';
import { runOnce } from './api/useApiQuery';
import { announceReselect } from './nav-reselect';
import { SessionProvider, useSession, type SessionState } from './session/session';

type NavItem = {
  href: string;
  key:
    | 'home'
    | 'talents'
    | 'upload'
    | 'review'
    | 'failed'
    | 'health'
    | 'users'
    | 'positions'
    | 'lists'
    | 'usage';
  adminOnly?: boolean;
};

const NAV_ITEMS: readonly NavItem[] = [
  { href: HOME_PATH, key: 'home' },
  { href: TALENTS_PATH, key: 'talents' },
  { href: UPLOAD_PATH, key: 'upload' },
  { href: REVIEW_PATH, key: 'review' },
  { href: FAILED_PATH, key: 'failed' },
  { href: ADMIN_USERS_PATH, key: 'users', adminOnly: true },
  { href: ADMIN_POSITIONS_PATH, key: 'positions', adminOnly: true },
  { href: ADMIN_LISTS_PATH, key: 'lists', adminOnly: true },
  { href: ADMIN_USAGE_PATH, key: 'usage', adminOnly: true },
  { href: HEALTH_PATH, key: 'health' },
];

/**
 * A protected page whose session is not known yet. Nothing that could move is drawn then: the menu
 * would grow from nothing to ten items and push the page down under the reader (CLS, P-06).
 */
function useWaitingForSession(): boolean {
  const { state, access } = useSession();
  return access === 'protected' && ['unchecked', 'checking', 'signedOut'].includes(state.status);
}

/**
 * The health page does not wait for the session, but its menu still depends on it. Until it is
 * known the content is mounted (and loads) without being painted, so that the menu filling in
 * moves nothing anyone has seen. It is painted after 3 s whatever happens (globals.css).
 */
function useSettling(): boolean {
  const { state, access } = useSession();
  return access === 'public' && ['unchecked', 'checking'].includes(state.status);
}

/**
 * Without a session only the pages that need none are offered (INT-012.1x). Admin-only pages are
 * offered to Admins only (FE-003 AC2); the page itself and the backend check the role as well.
 */
export function Nav() {
  const t = useTranslations('nav');
  const terms = useTerms();
  const pathname = usePathname();
  const { state } = useSession();
  // The empty <nav> stays, so the side column of a wide screen keeps its width.
  const waiting = useWaitingForSession();
  const settling = useSettling();
  const items = NAV_ITEMS.filter((item) => {
    if (waiting || settling) return false;
    if (state.status !== 'signedIn') return routeAccess(item.href) !== 'protected';
    return !item.adminOnly || state.session.user.role === 'ADMIN';
  });
  return (
    <nav aria-label={t('label')} className="app-nav">
      <ul>
        {items.map((item) => (
          <li key={item.href}>
            <AppLink
              href={item.href}
              aria-current={pathname === item.href ? 'page' : undefined}
              onClick={() => {
                if (pathname === item.href) announceReselect(item.href);
              }}
            >
              {item.key === 'talents' ? t('talents', terms) : t(item.key)}
            </AppLink>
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

const leaveAfterSignOut = () => redirectToSignIn({ remember: false });

/** FE-002 AC4: sign-out on every page (INT-002.1 `signOut`, then the sign-in page). */
export function SignOutButton({ onSignedOut = leaveAfterSignOut }: { onSignedOut?: () => void }) {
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
  const { state } = useSession();
  return (
    <header className="app-header">
      <AppLink href={HOME_PATH} className="app-name">
        {t('name')}
      </AppLink>
      <div className="app-header-actions">
        <LanguageSwitch />
        {state.status === 'signedIn' && <SignOutButton />}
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

/** The session could not be checked (not a 401): the page is not shown; "Try again" checks again. */
function SessionCheckFailed({ failure, onRetry }: { failure: ApiFailure; onRetry: () => void }) {
  const t = useTranslations('session');
  const tStates = useTranslations('states');
  const message = useFailureMessage(failure);
  return (
    <section aria-labelledby="session-error-title" className="state state-error" role="alert">
      <h1 id="session-error-title">{t('checkFailedTitle')}</h1>
      <p>{message}</p>
      <button type="button" onClick={onRetry}>
        {tStates('retry')}
      </button>
    </section>
  );
}

/** A protected page is shown only with a session; sign-in and public pages always are. */
export function SessionGate({ children }: { children: ReactNode }) {
  const { state, access, retry } = useSession();
  if (access !== 'protected') return <>{children}</>;
  switch (state.status) {
    case 'signedIn':
      return <>{children}</>;
    case 'unavailable':
      return <ServiceUnavailableBanner />;
    case 'error':
      return <SessionCheckFailed failure={state.failure} onRetry={retry} />;
    default:
      // unchecked / checking / signedOut (the move to sign-in is under way). Out of the flow: the
      // indicator must not move when the menu appears above the content.
      return (
        <div className="session-loading">
          <Loading />
        </div>
      );
  }
}

/** Skip link, header, navigation and main landmark; needs a LocaleProvider above it. */
export function ShellFrame({ children }: { children: ReactNode }) {
  const waiting = useWaitingForSession();
  const settling = useSettling();
  return (
    <>
      <SkipLink />
      <Header />
      <div className="app-body">
        <Nav />
        {/* A new element once the session is known: the page starts below the menu, it does not
            slide there. */}
        <main
          key={waiting ? 'waiting' : 'page'}
          id="main"
          className="app-main"
          tabIndex={-1}
          data-settling={settling || undefined}
        >
          <SessionGate>{children}</SessionGate>
        </main>
      </div>
    </>
  );
}

/**
 * FE-001 AC1: the signed-in user's saved language wins over the stored choice (ADR-0016). A switch
 * applies at once (and is kept in the browser as before); when signed in it is also saved on the
 * account with exactly one `updateMyPreferences` call (INT-011.1), so it follows the user to other
 * devices. Signed out (or on the sign-in pages) nothing is sent. A failed save is not retried: the
 * choice still applies on this device.
 */
export function SessionLocale({
  children,
  initialLocale,
}: {
  children: ReactNode;
  initialLocale?: Locale;
}) {
  const { state, signedIn } = useSession();
  const accountLanguage = state.status === 'signedIn' ? state.session.user.language : null;
  const sessionRef = useRef(state);
  const latest = useRef<Locale | null>(null);
  useEffect(() => {
    sessionRef.current = state;
  });

  const onLocaleChange = useCallback(
    (language: Locale) => {
      const current = sessionRef.current;
      if (current.status !== 'signedIn') return;
      latest.current = language;
      void runOnce(() => apiClient().PATCH('/me/preferences', { body: { language } })).then(
        (outcome) => {
          // Only the answer to the latest switch updates the session (two quick switches).
          if (
            outcome.ok &&
            latest.current === language &&
            outcome.data.user.language === language
          ) {
            signedIn(outcome.data);
          }
        },
      );
    },
    [signedIn],
  );

  return (
    <LocaleProvider
      initialLocale={initialLocale}
      accountLanguage={accountLanguage}
      onLocaleChange={onLocaleChange}
    >
      {children}
    </LocaleProvider>
  );
}

export function AppShell({
  children,
  initialLocale,
  session,
}: {
  children: ReactNode;
  initialLocale?: Locale;
  /** Start with this session state and make no session call (tests). */
  session?: SessionState;
}) {
  return (
    <SessionProvider initialState={session}>
      <SessionLocale initialLocale={initialLocale}>
        <ShellFrame>{children}</ShellFrame>
      </SessionLocale>
    </SessionProvider>
  );
}
