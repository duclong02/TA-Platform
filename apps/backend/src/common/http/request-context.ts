import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

export interface RequestContext {
  requestId: string;
}

const storage = new AsyncLocalStorage<RequestContext>();

/** The current request's context, if the code runs inside one (logs pick the request id from here). */
export function currentRequest(): RequestContext | undefined {
  return storage.getStore();
}

/** Run `fn` with a request context (jobs and tests; HTTP requests get one from the middleware). */
export function runWithRequestId<T>(requestId: string, fn: () => T): T {
  return storage.run({ requestId }, fn);
}

/** The Worker sends a UUID; anything else that is not a short opaque token is replaced. */
const ACCEPTED_ID = /^[A-Za-z0-9._-]{1,128}$/;

/**
 * X-Request-Id propagation (T-005): keep the Worker's id (ADR-0008) or make one, echo it on the
 * response, and make it available to logs and error bodies for the rest of the request.
 */
export function requestIdMiddleware(req: Request, res: Response, next: NextFunction): void {
  const given = req.headers['x-request-id'];
  const requestId = typeof given === 'string' && ACCEPTED_ID.test(given) ? given : randomUUID();
  res.setHeader('X-Request-Id', requestId);
  storage.run({ requestId }, next);
}
