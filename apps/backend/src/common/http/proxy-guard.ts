// X-Proxy-Auth guard (T-005, ADR-0008, TC-121). Mounted as plain middleware ahead of the router,
// so it runs on every /api/* path, including getHealth, unknown paths and the sign-in operations,
// before any body is parsed or any handler runs.
import { createHash, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { errorBody } from '../errors/error-body.js';
import type { JsonLogger } from '../logging/json-logger.js';
import { isApiPath } from './api-paths.js';
import { currentRequest } from './request-context.js';

const digest = (s: string): Buffer => createHash('sha256').update(s, 'utf8').digest();

/**
 * Constant-time check of a presented value against the accepted keys (current + next during a
 * rotation). Both sides are hashed first, so the comparison always runs on 32 bytes and takes the
 * same path for a wrong value of the right or the wrong length; every key is always compared.
 */
export function proxyKeyMatches(presented: string | undefined, keys: readonly string[]): boolean {
  const p = digest(presented ?? '');
  let ok = false;
  for (const k of keys) {
    // no short-circuit: compare against every key
    ok = timingSafeEqual(p, digest(k)) || ok;
  }
  return ok && presented !== undefined && presented.length > 0;
}

export function proxyGuardMiddleware(keys: readonly string[], logger: JsonLogger) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!isApiPath(req.path)) return next();
    const header = req.headers['x-proxy-auth'];
    const presented = typeof header === 'string' ? header : undefined;
    if (proxyKeyMatches(presented, keys)) return next();
    logger.warn('proxy auth refused', {
      method: req.method,
      reason: presented === undefined ? 'missing' : 'mismatch',
    });
    res.status(403).json(errorBody('FORBIDDEN', currentRequest()?.requestId));
  };
}
