// The sign-in link is `/sign-in/confirm#t=<token>` (ADR-0015): the token is in the fragment, so it
// never reaches a server log or a Referer. The confirm page reads it once and removes it from the
// address bar and the history entry before anything else happens (it lives on in memory only).

/** Contract `confirmSignInLink` body: `token` 32..128 characters. */
export const TOKEN_MIN = 32;
export const TOKEN_MAX = 128;

/** The `t` value of a `#t=...` fragment when it has the contract's length, else undefined. */
export function tokenFromHash(hash: string): string | undefined {
  const params = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);
  const token = params.get('t') ?? '';
  return token.length >= TOKEN_MIN && token.length <= TOKEN_MAX ? token : undefined;
}

/**
 * Reads the token from the current address and replaces the history entry with the same page
 * without a fragment. Returns undefined when the address has no usable token.
 */
export function takeTokenFromLocation(
  loc: Pick<Location, 'hash' | 'pathname' | 'search'> = window.location,
  history: Pick<History, 'replaceState' | 'state'> = window.history,
): { token?: string; hadFragment: boolean } {
  const hadFragment = loc.hash !== '' && loc.hash !== '#';
  const token = tokenFromHash(loc.hash);
  if (hadFragment) history.replaceState(history.state, '', `${loc.pathname}${loc.search}`);
  return { token, hadFragment };
}
