// CSRF check (T-005, ADR-0015): a state-changing /api request must carry the frontend's Origin.
import type { NextFunction, Request, Response } from 'express';
import { errorBody } from '../errors/error-body.js';
import type { JsonLogger } from '../logging/json-logger.js';
import { isApiPath } from './api-paths.js';
import { currentRequest } from './request-context.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function originCheckMiddleware(frontendOrigin: string, logger: JsonLogger) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (SAFE_METHODS.has(req.method) || !isApiPath(req.path)) return next();
    if (req.headers.origin === frontendOrigin) return next();
    logger.warn('origin refused', {
      method: req.method,
      reason: req.headers.origin === undefined ? 'missing' : 'mismatch',
    });
    res.status(403).json(errorBody('FORBIDDEN', currentRequest()?.requestId));
  };
}
