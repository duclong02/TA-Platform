import type { Request } from 'express';

export type SessionRole = 'ADMIN' | 'RECRUITER';

export interface SessionPrincipal {
  userId: string;
  role: SessionRole;
}

/** Looks up the signed-in user of a request. The real one (cookie, ADR-0015) comes with T-014. */
export abstract class SessionResolver {
  abstract resolve(req: Request): Promise<SessionPrincipal | null>;
}

/** Until sign-in exists nobody has a session, so every session operation answers 401. */
export class NoSessionResolver extends SessionResolver {
  resolve(): Promise<SessionPrincipal | null> {
    return Promise.resolve(null);
  }
}
