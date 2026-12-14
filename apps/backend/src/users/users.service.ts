// Users (T-014): BR-001, BR-002, BE-001 AC1-AC5, BE-003 AC1, INT-003, INT-004.5, ADR-0015.
// Every change runs in one transaction under one advisory lock, so the "at least one active
// Admin" rule (LAST_ADMIN, BE-001 AC4) holds under concurrency; the target row is locked too.
import { Inject, Injectable } from '@nestjs/common';
import type { components } from '@tahub/contracts';
import { AuditService } from '../audit/audit.service.js';
import { LINK_TTL_MINUTES, SignInLinkService } from '../auth/sign-in-links.js';
import { Clock } from '../clock/clock.js';
import { AppError } from '../common/errors/app-error.js';
import { JsonLogger } from '../common/logging/json-logger.js';
import { DATABASE, type Database } from '../database/database.module.js';
import { EmailSendError } from '../email/email-sender.js';
import { EmailService } from '../email/email.service.js';
import { invitationEmail } from '../email/templates.js';
import type { Prisma, User as UserRow } from '../generated/prisma/client.js';
import { OpsRefreshTrigger } from './ops-refresh.js';

export type UserDto = components['schemas']['User'];
export type Role = components['schemas']['Role'];
export type UserStatus = components['schemas']['UserStatus'];

/** One lock for every change to the user set (key = "tahub.users" as an int). Volume is tiny. */
const USERS_LOCK = 0x7461_6875; // 'tahu'

export function toUserDto(u: UserRow): UserDto {
  return {
    id: u.id,
    email: u.email,
    displayName: u.displayName,
    role: u.role,
    status: u.status,
    language: u.language,
    lastSignInAt: u.lastSignInAt?.toISOString() ?? null,
    version: u.version,
    createdAt: u.createdAt.toISOString(),
  };
}

const isUniqueViolation = (e: unknown): boolean =>
  (e as { code?: string }).code === 'P2002' ||
  JSON.stringify((e as { meta?: unknown }).meta ?? {}).includes('"23505"');

export interface UserChanges {
  version: number;
  role?: Role;
  status?: 'active' | 'deactivated';
  displayName?: string;
}

@Injectable()
export class UsersService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(SignInLinkService) private readonly links: SignInLinkService,
    @Inject(EmailService) private readonly email: EmailService,
    @Inject(OpsRefreshTrigger) private readonly opsRefresh: OpsRefreshTrigger,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(JsonLogger) private readonly logger: JsonLogger,
  ) {}

  /** BE-001 AC5 (Q-051): every signed-in user reads the full list. Oldest first, then id. */
  async list(q: { page: number; pageSize: number; status?: UserStatus }) {
    const where = q.status === undefined ? {} : { status: q.status };
    const [total, rows] = await this.db.$transaction([
      this.db.user.count({ where }),
      this.db.user.findMany({
        where,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    return { items: rows.map(toUserDto), page: q.page, pageSize: q.pageSize, total };
  }

  /**
   * BE-001 AC1, INT-003.2/.3: create the user as `invited` with its first sign-in link (one
   * transaction, audited), then email the link. If the email cannot be sent, the invite is kept
   * (the person can still ask for a link on the sign-in page) and the caller gets a retryable
   * 503 (TC-014; behaviour on failure: CTO to confirm).
   */
  async invite(
    actorId: string,
    input: { email: string; displayName: string; role: Role },
  ): Promise<UserDto> {
    const now = this.clock.now();
    let created: { user: UserRow; link: string };
    try {
      created = await this.db.$transaction(async (tx) => {
        await this.lock(tx);
        const user = await tx.user.create({
          data: {
            email: input.email,
            displayName: input.displayName,
            role: input.role,
            status: 'invited',
            createdAt: now,
            updatedAt: now,
          },
        });
        await this.audit.record(
          {
            action: 'user.invite',
            actorId,
            subjectType: 'user',
            subjectId: user.id,
            meta: { role: input.role },
          },
          tx,
        );
        const { link } = await this.links.issue(user.id, tx);
        return { user, link };
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw new AppError('EMAIL_ALREADY_EXISTS');
      throw e;
    }
    await this.opsRefresh.userSetChanged();
    try {
      await this.email.send(
        'invitation',
        created.user.email,
        invitationEmail({ link: created.link, validMinutes: LINK_TTL_MINUTES, role: input.role }),
      );
    } catch (e) {
      if (e instanceof EmailSendError) {
        this.logger.warn('invite_email_not_sent', { userId: created.user.id, reason: e.reason });
        throw new AppError('SERVICE_UNAVAILABLE', { retryable: true });
      }
      throw e;
    }
    return toUserDto(created.user);
  }

  /** BE-001 AC2-AC4, INT-003.4/.4x. */
  async update(actorId: string, userId: string, changes: UserChanges): Promise<UserDto> {
    const updated = await this.db.$transaction(async (tx) => {
      await this.lock(tx);
      const rows = await tx.$queryRaw<
        { id: string }[]
      >`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
      if (rows.length === 0) throw new AppError('NOT_FOUND');
      const cur = await tx.user.findUniqueOrThrow({ where: { id: userId } });
      if (cur.version !== changes.version) throw await this.versionConflict(tx, cur);

      const role = changes.role ?? cur.role;
      // "active" lifts a deactivation; someone who never signed in goes back to "invited".
      const status: UserStatus =
        changes.status === undefined
          ? cur.status
          : changes.status === 'deactivated'
            ? 'deactivated'
            : cur.status === 'deactivated'
              ? cur.lastSignInAt === null
                ? 'invited'
                : 'active'
              : cur.status;

      const wasActiveAdmin = cur.role === 'ADMIN' && cur.status === 'active';
      const staysActiveAdmin = role === 'ADMIN' && status === 'active';
      if (wasActiveAdmin && !staysActiveAdmin) {
        const others = await tx.user.count({
          where: { role: 'ADMIN', status: 'active', id: { not: cur.id } },
        });
        if (others === 0) throw new AppError('LAST_ADMIN');
      }

      const fields = (['role', 'status', 'displayName'] as const).filter(
        (f) => changes[f] !== undefined,
      );
      const now = this.clock.now();
      const user = await tx.user.update({
        where: { id: cur.id },
        data: {
          role,
          status,
          ...(changes.displayName === undefined ? {} : { displayName: changes.displayName }),
          version: { increment: 1 },
          updatedAt: now,
        },
      });
      if (status === 'deactivated') await tx.session.deleteMany({ where: { userId: cur.id } });
      await this.audit.record(
        {
          action: 'user.update',
          actorId,
          subjectType: 'user',
          subjectId: cur.id,
          meta: {
            fields: [...fields],
            fromRole: cur.role,
            role,
            fromStatus: cur.status,
            status,
            version: user.version,
          },
        },
        tx,
      );
      return user;
    });
    await this.opsRefresh.userSetChanged();
    return toUserDto(updated);
  }

  /**
   * FE-001 AC1, INT-011.1: the user's own language. Not an admin edit, so the version (optimistic
   * lock of updateUser) does not change and is not audited (BE-040 lists no preference event).
   */
  async setLanguage(userId: string, language: 'vi' | 'en'): Promise<void> {
    await this.db.user.update({
      where: { id: userId },
      data: { language, updatedAt: this.clock.now() },
    });
  }

  /**
   * ADR-0015 / TC-005: at start, if no Admin exists, create `email` as an active Admin (or promote
   * that user if it already exists). Idempotent and safe when several instances start together.
   * @returns what happened, for the start-up log.
   */
  async bootstrapAdmin(
    email: string,
    displayName: string,
  ): Promise<'created' | 'promoted' | 'exists'> {
    const result = await this.db.$transaction(async (tx) => {
      await this.lock(tx);
      if ((await tx.user.count({ where: { role: 'ADMIN' } })) > 0) return 'exists' as const;
      const now = this.clock.now();
      const existing = await tx.user.findUnique({ where: { email } });
      const user = existing
        ? await tx.user.update({
            where: { id: existing.id },
            data: { role: 'ADMIN', status: 'active', version: { increment: 1 }, updatedAt: now },
          })
        : await tx.user.create({
            data: {
              email,
              displayName,
              role: 'ADMIN',
              status: 'active',
              createdAt: now,
              updatedAt: now,
            },
          });
      await this.audit.record(
        {
          action: 'user.bootstrap_admin',
          actorId: null,
          subjectType: 'user',
          subjectId: user.id,
          meta: { result: existing ? 'promoted' : 'created' },
        },
        tx,
      );
      return existing ? ('promoted' as const) : ('created' as const);
    });
    if (result !== 'exists') await this.opsRefresh.userSetChanged();
    return result;
  }

  private async lock(tx: Prisma.TransactionClient): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${USERS_LOCK}::bigint)`;
  }

  /** 409 VERSION_CONFLICT with who/when (from the newest audit entry of the user). */
  private async versionConflict(tx: Prisma.TransactionClient, cur: UserRow): Promise<AppError> {
    const last = await tx.auditLog.findFirst({
      where: { entityType: 'user', entityId: cur.id, actorId: { not: null } },
      orderBy: { id: 'desc' },
      select: { actorId: true },
    });
    const by =
      last?.actorId == null
        ? null
        : await tx.user.findUnique({
            where: { id: last.actorId },
            select: { id: true, displayName: true },
          });
    return new AppError('VERSION_CONFLICT', {
      current: {
        version: cur.version,
        updatedAt: cur.updatedAt.toISOString(),
        ...(by ? { updatedBy: { id: by.id, displayName: by.displayName } } : {}),
      },
    });
  }
}
