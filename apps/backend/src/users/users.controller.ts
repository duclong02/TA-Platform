import { Body, Controller, HttpCode, Inject, Param, Query, Req } from '@nestjs/common';
import type { RequestWithSession } from '../common/auth/roles.guard.js';
import { Operation } from '../common/auth/operation.decorator.js';
import {
  Checker,
  email,
  integer,
  objectBody,
  oneOf,
  text,
  uuidParam,
} from '../common/validation.js';
import { UsersService, type Role, type UserDto, type UserStatus } from './users.service.js';

const ROLES: readonly Role[] = ['ADMIN', 'RECRUITER'];
const STATUSES: readonly UserStatus[] = ['invited', 'active', 'deactivated'];

/** The guard has set the principal for every non-PUBLIC operation. */
const actor = (req: RequestWithSession): string => (req.principal as { userId: string }).userId;

@Controller()
export class UsersController {
  constructor(@Inject(UsersService) private readonly users: UsersService) {}

  /** INT-003.1, INT-004.5. [ADMIN, RECRUITER]. */
  @Operation('listUsers')
  list(@Query() query: Record<string, unknown>) {
    const c = new Checker();
    for (const k of Object.keys(query))
      if (!['page', 'pageSize', 'status'].includes(k)) c.fail(k, 'unknown_parameter');
    const page = integer(c, 'page', query.page, { min: 1, fallback: 1, fromQuery: true });
    const pageSize = integer(c, 'pageSize', query.pageSize, {
      min: 1,
      max: 100,
      fallback: 25,
      fromQuery: true,
    });
    const status = oneOf(c, 'status', query.status, STATUSES, false);
    c.done();
    return this.users.list({
      page: page as number,
      pageSize: pageSize as number,
      ...(status === undefined ? {} : { status }),
    });
  }

  /** INT-003.2 (+ .3 the invitation email). [ADMIN]. */
  @Operation('inviteUser')
  @HttpCode(201)
  invite(@Req() req: RequestWithSession, @Body() body: unknown): Promise<UserDto> {
    const c = new Checker();
    const b = objectBody(c, body, ['email', 'displayName', 'role']);
    const input = {
      email: email(c, 'email', b.email),
      displayName: text(c, 'displayName', b.displayName, 1, 120),
      role: oneOf(c, 'role', b.role, ROLES),
    };
    c.done();
    return this.users.invite(
      actor(req),
      input as { email: string; displayName: string; role: Role },
    );
  }

  /** INT-003.4 / .4x. [ADMIN]. */
  @Operation('updateUser')
  update(
    @Req() req: RequestWithSession,
    @Param('userId') userId: string,
    @Body() body: unknown,
  ): Promise<UserDto> {
    const id = uuidParam('userId', userId);
    const c = new Checker();
    const b = objectBody(c, body, ['version', 'role', 'status', 'displayName']);
    const version = integer(c, 'version', b.version, { min: 1 });
    const role = oneOf(c, 'role', b.role, ROLES, false);
    const status = oneOf(c, 'status', b.status, ['active', 'deactivated'] as const, false);
    const displayName = text(c, 'displayName', b.displayName, 1, 120, false);
    if (b.role === undefined && b.status === undefined && b.displayName === undefined)
      c.fail('body', 'min_properties');
    c.done();
    return this.users.update(actor(req), id, {
      version: version as number,
      ...(role === undefined ? {} : { role }),
      ...(status === undefined ? {} : { status }),
      ...(displayName === undefined ? {} : { displayName }),
    });
  }
}
