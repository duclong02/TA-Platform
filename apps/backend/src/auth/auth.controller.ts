import { Body, Controller, HttpCode, Inject, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Clock } from '../clock/clock.js';
import { Operation } from '../common/auth/operation.decorator.js';
import type { RequestWithSession } from '../common/auth/roles.guard.js';
import type { SessionPrincipal } from '../common/auth/session.js';
import { Checker, email, objectBody } from '../common/validation.js';
import { AuthService, type SessionDto } from './auth.service.js';
import { clearedSessionCookie, sessionCookie } from './session-cookie.js';

/** The Worker sets X-Client-IP from CF-Connecting-IP (ADR-0008); trusted only behind the proxy secret. */
function clientIp(req: Request): string | null {
  const v = req.headers['x-client-ip'];
  if (typeof v !== 'string') return null;
  const ip = v.trim().toLowerCase();
  return ip.length > 0 && ip.length <= 64 ? ip : null;
}

/** The guard has set the principal (with the session row) for every non-PUBLIC operation. */
const principal = (req: RequestWithSession): Required<SessionPrincipal> =>
  req.principal as Required<SessionPrincipal>;

@Controller()
export class AuthController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(Clock) private readonly clock: Clock,
  ) {}

  /** INT-001.2. [PUBLIC]. Always 202 with the same body (BE-002 AC2, AC5). */
  @Operation('requestSignInLink')
  @HttpCode(202)
  async requestLink(@Req() req: Request, @Body() body: unknown): Promise<{ status: 'ACCEPTED' }> {
    const c = new Checker();
    const b = objectBody(c, body, ['email']);
    const address = email(c, 'email', b.email);
    c.done();
    await this.auth.requestLink(address as string, clientIp(req));
    return { status: 'ACCEPTED' };
  }

  /** INT-001.5 / .5x. [PUBLIC]. The only operation that consumes a link (scanner-safe, TC-007). */
  @Operation('confirmSignInLink')
  @HttpCode(200)
  async confirm(
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SessionDto> {
    const c = new Checker();
    const b = objectBody(c, body, ['token']);
    const token = b.token;
    if (token === undefined) c.fail('token', 'required');
    else if (typeof token !== 'string') c.fail('token', 'string');
    else if (token.length < 32) c.fail('token', 'too_short');
    else if (token.length > 128) c.fail('token', 'too_long');
    c.done();
    const { session, dto } = await this.auth.confirm(token as string);
    const maxAge = Math.floor((session.expiresAt.getTime() - this.clock.nowMs()) / 1000);
    res.setHeader('Set-Cookie', sessionCookie(session.cookieValue, maxAge));
    return dto;
  }

  /** INT-012.1. [ADMIN, RECRUITER]. 401 without a valid session (INT-012.1x, by the guard). */
  @Operation('getCurrentSession')
  current(@Req() req: RequestWithSession): Promise<SessionDto> {
    const p = principal(req);
    return this.auth.current(p.userId, p.expiresAt);
  }

  /** INT-002.1. [ADMIN, RECRUITER]. */
  @Operation('signOut')
  @HttpCode(204)
  async signOut(
    @Req() req: RequestWithSession,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const p = principal(req);
    await this.auth.signOut(p.userId, p.sessionId);
    res.setHeader('Set-Cookie', clearedSessionCookie());
  }
}
