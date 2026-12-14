import type { Request } from 'express';

export type SessionRole = 'ADMIN' | 'RECRUITER';

export interface SessionPrincipal {
  userId: string;
  role: SessionRole;
  /** Set by the real resolver (ADR-0015): the session row behind the cookie. */
  sessionId?: string;
  expiresAt?: Date;
}

/** Looks up the signed-in user of a request. The real one reads the session cookie (T-015, ADR-0015). */
export abstract class SessionResolver {
  abstract resolve(req: Request): Promise<SessionPrincipal | null>;
}
