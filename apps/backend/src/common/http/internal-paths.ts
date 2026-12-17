// TC-131 (a): the api never serves /internal/* (ADR-0009/ADR-0011: those routes live on the
// IAM-protected worker only). Any call to it on the api is 403 FORBIDDEN, whatever the path.
import type { NextFunction, Request, Response } from 'express';
import { errorBody } from '../errors/error-body.js';
import { currentRequest } from './request-context.js';

export function internalPathsRefused(req: Request, res: Response, next: NextFunction): void {
  if (req.path !== '/internal' && !req.path.startsWith('/internal/')) return next();
  res.status(403).json(errorBody('FORBIDDEN', currentRequest()?.requestId));
}
