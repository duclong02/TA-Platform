// TC-018 harness part: one origin for the app and its API (ADR-0008). Pure check used by the
// automatic `originGuard` fixture for every page request.

export interface OriginViolation {
  url: string;
  reason: 'foreign-origin' | 'cookie-to-foreign-origin';
}

const IGNORED_SCHEMES = /^(data|blob|about|chrome|chrome-extension):/;

/**
 * A request is fine when it goes to the app origin, or to a declared storage origin (signed URLs)
 * without a cookie. Only the origin is reported, never the path or query (they may hold tokens).
 */
export function checkRequestOrigin(
  url: string,
  headers: Record<string, string>,
  appOrigin: string,
  allowed: readonly string[],
): OriginViolation | undefined {
  if (IGNORED_SCHEMES.test(url)) return undefined;
  const origin = new URL(url).origin;
  if (origin === appOrigin) return undefined;
  if (headers.cookie !== undefined) return { url: origin, reason: 'cookie-to-foreign-origin' };
  if (!allowed.includes(origin)) return { url: origin, reason: 'foreign-origin' };
  return undefined;
}
