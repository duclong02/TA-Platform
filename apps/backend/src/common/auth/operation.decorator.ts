import { applyDecorators, RequestMapping, RequestMethod, SetMetadata } from '@nestjs/common';
import { OPERATIONS, type OperationId } from '../contract.generated.js';
import { API_PREFIX } from '../http/api-paths.js';

export const OPERATION_ID = Symbol('tahub:operationId');

/** Nest route path of a contract operation: `/api/v1/talents/:talentId`; internal ones have no prefix. */
export function routePath(id: OperationId): string {
  const op = OPERATIONS[id];
  const base = (op.roles as readonly string[]).includes('INTERNAL') ? '' : API_PREFIX;
  return base + op.path.replace(/\{(\w+)\}/g, ':$1');
}

/**
 * The only way to declare a backend route (T-005, TC-096 "no undocumented endpoint"): method and
 * path come from the contract table, and the x-roles guard reads the operation's roles from it.
 */
export function Operation(id: OperationId): MethodDecorator {
  const method = RequestMethod[OPERATIONS[id].method as keyof typeof RequestMethod];
  return applyDecorators(
    SetMetadata(OPERATION_ID, id),
    RequestMapping({ path: routePath(id), method }),
  );
}
