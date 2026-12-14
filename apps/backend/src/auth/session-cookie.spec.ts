// TC-107 (cookie attributes, unit part): __Host- prefix, Secure, HttpOnly, SameSite=Lax, Path=/,
// no Domain, bounded lifetime; malformed values are never looked up.
import { clearedSessionCookie, readSessionCookie, sessionCookie } from './session-cookie.js';

const id = 'A'.repeat(43);

describe('session cookie', () => {
  it('is __Host- scoped, Secure, HttpOnly, SameSite=Lax, Path=/, without Domain, with Max-Age', () => {
    const c = sessionCookie(id, 3600);
    expect(c).toBe(
      `__Host-tahub_session=${id}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=3600`,
    );
    expect(c).not.toMatch(/Domain=/i);
  });

  it('never has a negative Max-Age; clearing sets Max-Age=0 with the same attributes', () => {
    expect(sessionCookie(id, -5)).toMatch(/Max-Age=0$/);
    expect(clearedSessionCookie()).toBe(
      '__Host-tahub_session=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0',
    );
  });

  it.each([
    [undefined, null],
    ['', null],
    [`__Host-tahub_session=${id}`, id],
    [`a=1; __Host-tahub_session=${id}; b=2`, id],
    [`tahub_session=${id}`, null], // without the prefix: not ours
    ['__Host-tahub_session=short', null],
    [`__Host-tahub_session=${'A'.repeat(42)}*`, null],
  ])('reads %j as %j', (cookie, expected) => {
    expect(readSessionCookie({ headers: cookie === undefined ? {} : { cookie } })).toBe(expected);
  });
});
