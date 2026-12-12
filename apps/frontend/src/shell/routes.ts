// Routing convention (ADR-0003): static routes only; a record page takes its id as a query parameter,
// e.g. `/talents/view?id=<uuid>`. Search text and personal data never go into the page URL (ADR-0008
// round 2): only the parameters below are allowed, and their values are checked.

export const SIGN_IN_PATH = '/sign-in';
export const HOME_PATH = '/';
export const HEALTH_PATH = '/health';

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
