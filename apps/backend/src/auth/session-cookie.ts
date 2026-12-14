// The session cookie (ADR-0015, contract securitySchemes.sessionCookie, TC-107). `__Host-` pins it
// to the one origin (Secure, Path=/, no Domain); HttpOnly keeps it from page scripts; SameSite=Lax
// plus the Origin check on non-GET requests is the CSRF defence. The value is an opaque random id;
// only its SHA-256 is stored.
import type { Request } from 'express';

export const SESSION_COOKIE = '__Host-tahub_session';

/** 32 random bytes as base64url (what SessionService issues). Anything else is not looked up. */
const SESSION_ID = /^[A-Za-z0-9_-]{43}$/;

const ATTRIBUTES = 'Path=/; Secure; HttpOnly; SameSite=Lax';

/** The session id from the Cookie header, or null (missing or malformed: no database read). */
export function readSessionCookie(req: Pick<Request, 'headers'>): string | null {
  const header = req.headers.cookie;
  if (typeof header !== 'string') return null;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0 || part.slice(0, eq).trim() !== SESSION_COOKIE) continue;
    const value = part.slice(eq + 1).trim();
    return SESSION_ID.test(value) ? value : null;
  }
  return null;
}

/** `Set-Cookie` for a new session; Max-Age is the whole seconds left until the session ends. */
export function sessionCookie(id: string, maxAgeSeconds: number): string {
  return `${SESSION_COOKIE}=${id}; ${ATTRIBUTES}; Max-Age=${Math.max(0, maxAgeSeconds)}`;
}

/** `Set-Cookie` that removes the cookie (sign-out). */
export function clearedSessionCookie(): string {
  return `${SESSION_COOKIE}=; ${ATTRIBUTES}; Max-Age=0`;
}
