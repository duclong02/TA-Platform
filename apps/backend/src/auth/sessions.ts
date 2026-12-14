// Server-side sessions (T-015, ADR-0015, BE-002 AC4/AC6, BE-001 AC3). One row per sign-in; the
// cookie carries an opaque id whose SHA-256 is the row key. Every API call reads the row: an
// expired session or a user who is no longer active gets 401 on the very next call.
import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { Clock } from '../clock/clock.js';
import { sessionEndsAt } from '../clock/time-rules.js';
import { SessionResolver, type SessionPrincipal } from '../common/auth/session.js';
import { DATABASE, type Database } from '../database/database.module.js';
import type { Prisma } from '../generated/prisma/client.js';
import { readSessionCookie } from './session-cookie.js';
import { hashToken } from './sign-in-links.js';

export interface NewSession {
  /** The cookie value. Never stored, never logged. */
  cookieValue: string;
  sessionId: string;
  expiresAt: Date;
}

@Injectable()
export class SessionService {
  constructor(@Inject(Clock) private readonly clock: Clock) {}

  /** Ends at the earlier of 23:59:59 Asia/Ho_Chi_Minh and 12 h after sign-in (BE-002, TC-010). */
  async create(userId: string, tx: Pick<Prisma.TransactionClient, 'session'>): Promise<NewSession> {
    const cookieValue = randomBytes(32).toString('base64url');
    const now = this.clock.now();
    const expiresAt = sessionEndsAt(now);
    const row = await tx.session.create({
      data: { idHash: hashToken(cookieValue), userId, expiresAt, createdAt: now },
      select: { id: true },
    });
    return { cookieValue, sessionId: row.id, expiresAt };
  }
}

/** The real resolver: cookie -> session row -> active user (ADR-0015). */
@Injectable()
export class DbSessionResolver extends SessionResolver {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(Clock) private readonly clock: Clock,
  ) {
    super();
  }

  async resolve(req: Request): Promise<SessionPrincipal | null> {
    const id = readSessionCookie(req);
    if (id === null) return null;
    const row = await this.db.session.findUnique({
      where: { idHash: hashToken(id) },
      select: {
        id: true,
        expiresAt: true,
        user: { select: { id: true, role: true, status: true } },
      },
    });
    if (row === null) return null;
    // Valid up to and including the end second (sessionEndsAt is 23:59:59 or sign-in + 12 h).
    if (this.clock.nowMs() > row.expiresAt.getTime()) return null;
    if (row.user.status !== 'active') return null; // BE-001 AC3
    return {
      userId: row.user.id,
      role: row.user.role,
      sessionId: row.id,
      expiresAt: row.expiresAt,
    };
  }
}
