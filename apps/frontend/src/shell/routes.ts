// Routing convention (ADR-0003): static routes only; a record page takes its id as a query parameter,
// e.g. `/talents/view?id=<uuid>`. Search text and personal data never go into the page URL (ADR-0008
// round 2): only the parameters below are allowed, and their values are checked.

export const SIGN_IN_PATH = '/sign-in';
export const SIGN_IN_CONFIRM_PATH = '/sign-in/confirm';
export const HOME_PATH = '/';
export const HEALTH_PATH = '/health';
/** FE-010: the talent list and search (search text never in the URL, TC-126). */
export const TALENTS_PATH = '/talents';
/** FE-012: create a talent by hand (T-029). */
export const TALENT_NEW_PATH = '/talents/new';
/** FE-011: one talent, `?id=<uuid>` (ADR-0003). */
export const TALENT_VIEW_PATH = '/talents/view';
/** FE-020: upload a CV or take photos (T-040), every signed-in user. */
export const UPLOAD_PATH = '/upload';
/** FE-021 AC1: the review queue of PARSED drafts (T-046). */
export const REVIEW_PATH = '/review';
/** FE-021: one parsed draft in the review queue, `?id=<parse item id>` (ADR-0003; page in T-045). */
export const REVIEW_ITEM_PATH = '/review/item';
/** FE-022 AC1: the failed list (T-047). */
export const FAILED_PATH = '/failed';
/** FE-022: one FAILED item, `?id=<parse item id>` (page in T-046). */
export const FAILED_ITEM_PATH = '/failed/item';
/** FE-003: Admin-only user management (BR-002). */
export const ADMIN_USERS_PATH = '/admin/users';
/** FE-030 AC1 (Admin): positions catalogue. */
export const ADMIN_POSITIONS_PATH = '/admin/positions';
/** FE-040 AC1: status and channel lists. */
export const ADMIN_LISTS_PATH = '/admin/lists';
/** FE-040 AC2 (Admin): database and file-storage usage (CTO decision #40). */
export const ADMIN_USAGE_PATH = '/admin/usage';

/**
 * How a page relates to the session (INT-012):
 * - `signIn`: the sign-in pages themselves. No session check on load (the user is signing in).
 * - `public`: needs no session (`getHealth` is PUBLIC); the session is checked, a 401 is not a redirect.
 * - `protected`: everything else; a 401 from `getCurrentSession` opens the sign-in page (INT-012.1x).
 */
export type RouteAccess = 'signIn' | 'public' | 'protected';

const stripSlash = (path: string) => (path.length > 1 ? path.replace(/\/+$/, '') : path);

export function routeAccess(pathname: string): RouteAccess {
  const p = stripSlash(pathname);
  if (p === SIGN_IN_PATH || p === SIGN_IN_CONFIRM_PATH) return 'signIn';
  if (p === HEALTH_PATH) return 'public';
  return 'protected';
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const POSITIVE_INT = /^[1-9][0-9]{0,5}$/;

const allowedParams = {
  id: (v: string) => UUID.test(v),
  page: (v: string) => POSITIVE_INT.test(v),
} as const;

export type PageParams = { [K in keyof typeof allowedParams]?: string | number };

/** Builds an in-app link. Throws on a parameter that is not allowed or a value of the wrong shape. */
export function buildHref(path: string, params: PageParams = {}): string {
  if (!path.startsWith('/') || path.includes('?') || path.includes('#')) {
    throw new Error(`buildHref: path must be a plain static path: ${path}`);
  }
  const search = new URLSearchParams();
  for (const [key, raw] of Object.entries(params)) {
    if (raw === undefined) continue;
    const check = allowedParams[key as keyof typeof allowedParams];
    const value = String(raw);
    if (!check) throw new Error(`buildHref: query parameter "${key}" is not allowed`);
    if (!check(value)) throw new Error(`buildHref: invalid value for "${key}"`);
    search.set(key, value);
  }
  const qs = search.toString();
  return qs ? `${path}?${qs}` : path;
}

/** Where to go after sign-in (TC-129: the deep link is kept). Path and allowed query only. */
export const RETURN_TO_STORAGE_KEY = 'tahub.returnTo';

/** A same-origin in-app path with only allowed parameters, or undefined. Never a sign-in page. */
export function safeReturnTo(value: string | null | undefined): string | undefined {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.includes('#')) {
    return undefined;
  }
  let url: URL;
  try {
    url = new URL(value, 'http://app.invalid');
  } catch {
    return undefined;
  }
  if (url.origin !== 'http://app.invalid' || routeAccess(url.pathname) === 'signIn')
    return undefined;
  const params: Record<string, string> = {};
  for (const [key, v] of url.searchParams) {
    if (!(key in allowedParams)) return undefined;
    params[key] = v;
  }
  try {
    return buildHref(url.pathname, params);
  } catch {
    return undefined;
  }
}

/** Keeps the page the user wanted (TC-129) before moving to sign-in. Storage errors are ignored. */
export function rememberReturnTo(pathAndQuery: string): void {
  const safe = safeReturnTo(pathAndQuery);
  try {
    if (safe && safe !== HOME_PATH) globalThis.localStorage?.setItem(RETURN_TO_STORAGE_KEY, safe);
    else globalThis.localStorage?.removeItem(RETURN_TO_STORAGE_KEY);
  } catch {
    // storage blocked: the user lands on the home page after sign-in
  }
}

/** The kept page (once), or the home page. */
export function takeReturnTo(): string {
  let stored: string | null = null;
  try {
    stored = globalThis.localStorage?.getItem(RETURN_TO_STORAGE_KEY) ?? null;
    globalThis.localStorage?.removeItem(RETURN_TO_STORAGE_KEY);
  } catch {
    stored = null;
  }
  return safeReturnTo(stored) ?? HOME_PATH;
}
