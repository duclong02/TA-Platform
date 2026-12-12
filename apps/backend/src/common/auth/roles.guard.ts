// x-roles guard (T-005, BE-003, TC-106): reads each route's roles from the contract table.
import { Inject, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { APP_CONFIG } from '../../config/config.module.js';
import type { AppConfig } from '../../config/config.js';
import { OPERATIONS, type OperationId } from '../contract.generated.js';
import { AppError } from '../errors/app-error.js';
import { isApiPath } from '../http/api-paths.js';
import { OPERATION_ID } from './operation.decorator.js';
import { SessionResolver, type SessionPrincipal } from './session.js';

export interface RequestWithSession extends Request {
  principal?: SessionPrincipal;
}

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(SessionResolver) private readonly sessions: SessionResolver,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (ctx.getType() !== 'http') return true;
    const req = ctx.switchToHttp().getRequest<RequestWithSession>();
    const id = this.reflector.get<OperationId | undefined>(OPERATION_ID, ctx.getHandler());
    if (id === undefined) {
      // Fail closed: an /api route that is not a contract operation is never served.
      if (isApiPath(req.path)) throw new AppError('FORBIDDEN');
      return true; // test hooks (/__test/*), mounted only with ENABLE_TEST_HOOKS (TC-143)
    }
    const roles = OPERATIONS[id].roles as readonly string[];
    if (roles.includes('PUBLIC')) return true;
    if (roles.includes('INTERNAL')) {
      // Authenticated by Cloud Run IAM (OIDC) in front of the worker service; never served by the API.
      if (this.config.role === 'worker') return true;
      throw new AppError('FORBIDDEN');
    }
    const principal = await this.sessions.resolve(req);
    if (principal === null) throw new AppError('UNAUTHENTICATED');
    if (!roles.includes(principal.role)) throw new AppError('FORBIDDEN');
    req.principal = principal;
    return true;
  }
}
