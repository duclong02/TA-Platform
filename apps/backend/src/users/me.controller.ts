import { Body, Controller, Inject, Req } from '@nestjs/common';
import { AuthService, type SessionDto } from '../auth/auth.service.js';
import { Operation } from '../common/auth/operation.decorator.js';
import type { RequestWithSession } from '../common/auth/roles.guard.js';
import type { SessionPrincipal } from '../common/auth/session.js';
import { Checker, objectBody, oneOf } from '../common/validation.js';
import { UsersService } from './users.service.js';

const LANGUAGES = ['vi', 'en'] as const;

/** INT-011.1 (T-020 backend part): the user's own UI language, stored on the account (FE-001 AC1). */
@Controller()
export class MeController {
  constructor(
    @Inject(UsersService) private readonly users: UsersService,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  /** [ADMIN, RECRUITER]. Answers the Session, like getCurrentSession, so the app state stays one shape. */
  @Operation('updateMyPreferences')
  async update(@Req() req: RequestWithSession, @Body() body: unknown): Promise<SessionDto> {
    const c = new Checker();
    const b = objectBody(c, body, ['language']);
    const language = oneOf(c, 'language', b.language, LANGUAGES);
    c.done();
    const p = req.principal as Required<SessionPrincipal>;
    await this.users.setLanguage(p.userId, language as (typeof LANGUAGES)[number]);
    return this.auth.current(p.userId, p.expiresAt);
  }
}
