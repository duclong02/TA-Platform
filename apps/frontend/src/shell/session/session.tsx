'use client';
// INT-012 session bootstrap (FE-002, ADR-0015). `getCurrentSession` is called once per app load,
// not on every client-side route change (contract, INT-012.1); the answer is kept here for the
// lifetime of the page. A 401 is the expected "signed out" answer (INT-012.1x): on a protected page
// the user goes to the sign-in page, on a public page (health) the page stays. The sign-in pages
// themselves do not check (the user is signing in); a later move to a protected page does.
import type { components } from '@tahub/contracts';
import { usePathname } from 'next/navigation';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { apiClient, redirectToSignIn } from '../api/client';
import type { ApiFailure } from '../api/failure';
import { loadWithOneRetry, type Sleep } from '../api/useApiQuery';
import { routeAccess, type RouteAccess } from '../routes';

export type Session = components['schemas']['Session'];

export type SessionState =
  | { status: 'unchecked' }
  | { status: 'checking' }
  /** 503: banner while the one automatic retry waits (FE-020 AC7). */
  | { status: 'unavailable'; retryAfterSeconds: number }
  | { status: 'signedIn'; session: Session }
  | { status: 'signedOut' }
  | { status: 'error'; failure: ApiFailure };

export type SessionLoader = () => ReturnType<ReturnType<typeof apiClient>['GET']>;

const loadCurrentSession: SessionLoader = () => apiClient().GET('/auth/sessions/current');

type SessionContextValue = {
  state: SessionState;
  access: RouteAccess;
  /** After `confirmSignInLink` (INT-001.5): its `Session` answer is the signed-in state. */
  signedIn: (session: Session) => void;
  /** "Try again" after a failed check. */
  retry: () => void;
};

const SessionContext = createContext<SessionContextValue>({
  state: { status: 'unchecked' },
  access: 'protected',
  signedIn: () => {},
  retry: () => {},
});

export const useSession = () => useContext(SessionContext);

export function SessionProvider({
  children,
  load = loadCurrentSession,
  onSignedOut = redirectToSignIn,
  pathname: pathnameOverride,
  initialState,
  sleep,
}: {
  children: ReactNode;
  /** `getCurrentSession` (tests pass a stub). */
  load?: SessionLoader;
  /** Called on a protected page without a session (INT-012.1x). */
  onSignedOut?: () => void;
  /** Current path (tests); defaults to the router's. */
  pathname?: string;
  /** Start in this state without calling the backend (tests). */
  initialState?: SessionState;
  sleep?: Sleep;
}) {
  const routerPath = usePathname();
  const pathname =
    pathnameOverride ?? routerPath ?? (typeof window === 'undefined' ? '/' : location.pathname);
  const access = routeAccess(pathname);
  const [state, setState] = useState<SessionState>(initialState ?? { status: 'unchecked' });
  const started = useRef(initialState !== undefined);
  const firstPage = useRef(true);
  const loadRef = useRef(load);
  const sleepRef = useRef(sleep);
  const signedOutRef = useRef(onSignedOut);
  useEffect(() => {
    loadRef.current = load;
    sleepRef.current = sleep;
    signedOutRef.current = onSignedOut;
  });

  const check = useCallback(() => {
    setState({ status: 'checking' });
    void loadWithOneRetry(() => loadRef.current(), {
      sleep: sleepRef.current,
      onUnavailable: (s) => setState({ status: 'unavailable', retryAfterSeconds: s }),
    }).then((outcome) => {
      if (outcome.ok) setState({ status: 'signedIn', session: outcome.data as Session });
      else if (outcome.failure.kind === 'http' && outcome.failure.status === 401)
        setState({ status: 'signedOut' });
      else setState({ status: 'error', failure: outcome.failure });
    });
  }, []);

  // Once per app load: on the first page unless it is a sign-in page, else on the first move to a
  // protected page. The ref also keeps React's development double effect from calling twice.
  useEffect(() => {
    const first = firstPage.current;
    firstPage.current = false;
    if (started.current) return;
    if (access === 'protected' || (first && access === 'public')) {
      started.current = true;
      check();
    }
  }, [access, check]);

  useEffect(() => {
    if (state.status === 'signedOut' && access === 'protected') signedOutRef.current();
  }, [state.status, access]);

  // A page restored from the back/forward cache after sign-out must not show old data (TC-016).
  useEffect(() => {
    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted) location.reload();
    };
    window.addEventListener('pageshow', onPageShow);
    return () => window.removeEventListener('pageshow', onPageShow);
  }, []);

  const signedIn = useCallback((session: Session) => {
    started.current = true;
    setState({ status: 'signedIn', session });
  }, []);

  const value = useMemo<SessionContextValue>(
    () => ({ state, access, signedIn, retry: check }),
    [state, access, signedIn, check],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}
