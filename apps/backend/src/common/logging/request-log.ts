import type { NextFunction, Request, Response } from 'express';
import { currentRequest } from '../http/request-context.js';
import type { JsonLogger } from './json-logger.js';

/**
 * One line per request with method, route template, status and duration only (T-005, ADR-0008
 * round 2): never the URL, query string, headers or body, so no search text or personal data.
 */
export function requestLogMiddleware(logger: JsonLogger) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const start = process.hrtime.bigint();
    // 'finish' fires outside the request's async context, so keep the id now.
    const requestId = currentRequest()?.requestId;
    res.on('finish', () => {
      const route = (req.route as { path?: string } | undefined)?.path ?? '(unmatched)';
      logger.info('request', {
        requestId,
        method: req.method,
        route,
        status: res.statusCode,
        durationMs: Number((process.hrtime.bigint() - start) / 1000n) / 1000,
      });
    });
    next();
  };
}
