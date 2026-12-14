// Sign-in link issuing (ADR-0015), shared by inviteUser (T-014, INT-003.3) and
// requestSignInLink (T-015). 32 random bytes, only the SHA-256 is stored; valid 1 hour; the
// token travels in the URL fragment so it never reaches a server log or a Referer.
import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { Clock } from '../clock/clock.js';
import { LINK_TTL_MS } from '../clock/time-rules.js';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/config.js';
import type { Prisma } from '../generated/prisma/client.js';

export const LINK_TTL_MINUTES = LINK_TTL_MS / 60_000;

export const hashToken = (token: string): Uint8Array<ArrayBuffer> =>
  new Uint8Array(createHash('sha256').update(token, 'utf8').digest());

export interface IssuedLink {
  /** `<frontend origin>/sign-in/confirm#t=<token>`. Goes into the email only; never logged. */
  link: string;
  expiresAt: Date;
}

@Injectable()
export class SignInLinkService {
  constructor(
    @Inject(Clock) private readonly clock: Clock,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async issue(
    userId: string,
    tx: Pick<Prisma.TransactionClient, 'signInLink'>,
  ): Promise<IssuedLink> {
    const token = randomBytes(32).toString('base64url'); // 256 bits (TC-006: at least 128)
    const now = this.clock.now();
    const expiresAt = new Date(now.getTime() + LINK_TTL_MS);
    await tx.signInLink.create({
      data: { tokenHash: hashToken(token), userId, expiresAt, createdAt: now },
    });
    return { link: `${this.config.frontendOrigin}/sign-in/confirm#t=${token}`, expiresAt };
  }
}
