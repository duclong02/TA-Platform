// Magic-link sign-in (T-015): BR-004, BE-002 AC1-AC6, BE-001 AC3, INT-001.2/.3/.5/.5x, INT-002.1,
// INT-012.1, ADR-0015.
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { Inject, Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { Clock } from '../clock/clock.js';
import { AppError } from '../common/errors/app-error.js';
import { JsonLogger } from '../common/logging/json-logger.js';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/config.js';
import { DATABASE, type Database } from '../database/database.module.js';
import { EmailSendError } from '../email/email-sender.js';
import { EmailService } from '../email/email.service.js';
import { signInLinkEmail } from '../email/templates.js';
import type { Prisma } from '../generated/prisma/client.js';
import { OpsRefreshTrigger } from '../users/ops-refresh.js';
import { toUserDto, type UserDto } from '../users/users.service.js';
import { SessionService, type NewSession } from './sessions.js';
import { hashToken, LINK_TTL_MINUTES, SignInLinkService } from './sign-in-links.js';

const HOUR_MS = 3_600_000;

export interface SessionDto {
  user: UserDto;
  expiresAt: string;
}

type RequestOutcome = 'sent' | 'not_eligible' | 'rate_limited' | 'send_failed';

/** Rate-limit key: SHA-256 of `kind:value`, so neither an address nor an IP is stored. */
const rateKey = (kind: 'email' | 'ip', value: string): Uint8Array<ArrayBuffer> =>
  new Uint8Array(createHash('sha256').update(`${kind}:${value}`, 'utf8').digest());

/** Advisory-lock id from the first 8 bytes of a key (serialises check-then-insert per key). */
const lockId = (key: Uint8Array): bigint => Buffer.from(key).readBigInt64BE(0);

/**
 * TC-008 / P-10 (anti-enumeration by timing): a request that sends no email waits about as long as
 * a send takes on this instance (moving average of recent sends), so the known and unknown cases
 * answer in about the same time. Wall-clock delay, not a time rule, so it does not use the Clock.
 */
export class SendTimeEqualizer {
  private avgMs: number | undefined;

  record(ms: number): void {
    this.avgMs = this.avgMs === undefined ? ms : this.avgMs * 0.8 + ms * 0.2;
  }

  pad(elapsedMs: number): Promise<void> {
    const wait = Math.min(5_000, (this.avgMs ?? 0) - elapsedMs);
    return wait > 0 ? new Promise((r) => setTimeout(r, wait)) : Promise.resolve();
  }
}

@Injectable()
export class AuthService {
  private readonly equalizer = new SendTimeEqualizer();

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(SignInLinkService) private readonly links: SignInLinkService,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(EmailService) private readonly email: EmailService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(OpsRefreshTrigger) private readonly opsRefresh: OpsRefreshTrigger,
    @Inject(JsonLogger) private readonly logger: JsonLogger,
  ) {}

  /**
   * INT-001.2/.3. The caller always answers 202 ACCEPTED, whatever happens here (BE-002 AC2, AC5).
   * A link is issued only to an invited or active user and only within 5 requests per email and
   * 20 per client IP in the last hour (values from config); requests over a limit are not counted.
   */
  async requestLink(email: string, clientIp: string | null): Promise<void> {
    const started = performance.now();
    const issued = await this.db.$transaction(async (tx) => {
      const now = this.clock.now();
      const since = new Date(now.getTime() - HOUR_MS);
      const emailKey = rateKey('email', email);
      // No X-Client-IP (only possible off the Worker path, which the proxy secret already refuses):
      // one shared bucket, so a missing header never escapes the limit.
      const ipKey = rateKey('ip', clientIp ?? 'unknown');
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${lockId(emailKey)}::bigint)`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${lockId(ipKey)}::bigint)`;
      const [byEmail, byIp] = await Promise.all([
        tx.rateLimitEvent.count({
          where: { kind: 'email', keyHash: emailKey, createdAt: { gt: since } },
        }),
        tx.rateLimitEvent.count({
          where: { kind: 'ip', keyHash: ipKey, createdAt: { gt: since } },
        }),
      ]);
      if (byEmail >= this.config.rateLimitEmailPerHour || byIp >= this.config.rateLimitIpPerHour)
        return { outcome: 'rate_limited' as const };
      await tx.rateLimitEvent.createMany({
        data: [
          { kind: 'email', keyHash: emailKey, createdAt: now },
          { kind: 'ip', keyHash: ipKey, createdAt: now },
        ],
      });
      const user = await tx.user.findUnique({
        where: { email },
        select: { id: true, status: true },
      });
      if (user === null || user.status === 'deactivated')
        return { outcome: 'not_eligible' as const };
      const { link } = await this.links.issue(user.id, tx);
      return { outcome: 'sent' as const, link };
    });

    let outcome: RequestOutcome = issued.outcome;
    if (issued.outcome === 'sent') {
      const sendStart = performance.now();
      try {
        await this.email.send(
          'sign_in',
          email,
          signInLinkEmail({ link: issued.link, validMinutes: LINK_TTL_MINUTES }),
        );
        this.equalizer.record(performance.now() - sendStart);
      } catch (e) {
        if (!(e instanceof EmailSendError)) throw e;
        outcome = 'send_failed'; // logged by EmailService as email_send_failed; still 202
      }
    } else {
      await this.equalizer.pad(performance.now() - started);
    }
    this.logger.info('sign_in_link_requested', { metric: 'sign_in_link_requested', outcome });
  }

  /**
   * INT-001.5 / .5x. Consumes the link in one statement (single use under concurrency, TC-006),
   * then signs the user in: `invited` becomes `active` on the first sign-in (ADR-0015). A link that
   * is unknown, used, expired (1 h, TC-009) or whose user is not active is 401 LINK_INVALID.
   */
  async confirm(token: string): Promise<{ session: NewSession; dto: SessionDto }> {
    const result = await this.db.$transaction(async (tx) => {
      const now = this.clock.now();
      const used = await tx.$queryRaw<{ user_id: string }[]>`
        UPDATE sign_in_links SET used_at = ${now}
        WHERE token_hash = ${hashToken(token)} AND used_at IS NULL AND expires_at > ${now}
        RETURNING user_id`;
      const userId = used[0]?.user_id;
      if (userId === undefined) return null;
      // Row lock: serialises with a concurrent deactivation (updateUser locks the same row).
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
      const cur = await tx.user.findUniqueOrThrow({ where: { id: userId } });
      if (cur.status === 'deactivated') return null; // link stays consumed
      const firstSignIn = cur.status === 'invited';
      const user = await tx.user.update({
        where: { id: userId },
        data: {
          lastSignInAt: now,
          ...(firstSignIn ? { status: 'active', version: { increment: 1 }, updatedAt: now } : {}),
        },
      });
      const session = await this.sessions.create(userId, tx);
      await this.audit.record(
        {
          action: 'auth.sign_in',
          actorId: userId,
          subjectType: 'user',
          subjectId: userId,
          meta: { sessionId: session.sessionId, firstSignIn },
        },
        tx,
      );
      return { user, session, firstSignIn };
    });
    if (result === null) throw new AppError('LINK_INVALID');
    if (result.firstSignIn) await this.opsRefresh.userSetChanged(); // the active user set changed
    return {
      session: result.session,
      dto: { user: toUserDto(result.user), expiresAt: result.session.expiresAt.toISOString() },
    };
  }

  /** INT-012.1. */
  async current(userId: string, expiresAt: Date): Promise<SessionDto> {
    const user = await this.db.user.findUniqueOrThrow({ where: { id: userId } });
    return { user: toUserDto(user), expiresAt: expiresAt.toISOString() };
  }

  /** INT-002.1, BE-002 AC6: the row goes, so the old cookie is dead even if a copy is replayed. */
  async signOut(userId: string, sessionId: string): Promise<void> {
    await this.db.$transaction(async (tx: Prisma.TransactionClient) => {
      await tx.session.deleteMany({ where: { id: sessionId } });
      await this.audit.record(
        {
          action: 'auth.sign_out',
          actorId: userId,
          subjectType: 'user',
          subjectId: userId,
          meta: { sessionId },
        },
        tx,
      );
    });
  }
}
