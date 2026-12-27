// Global exception filter (T-005): every error leaves as the contract's `Error` body with VI/EN
// messages and the request id; database outages become 503 SERVICE_UNAVAILABLE with
// details.reason and Retry-After: 60 (TC-136); unknown errors are 500 INTERNAL_ERROR and are logged
// redacted, never echoed to the client.
import {
  Catch,
  HttpException,
  Inject,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { Response } from 'express';
import type { ErrorCode } from '../contract.generated.js';
import { currentRequest } from '../http/request-context.js';
import { JsonLogger } from '../logging/json-logger.js';
import { AppError } from './app-error.js';
import { classifyDbError, serviceUnavailable } from './db-errors.js';
import { errorBody, RETRY_AFTER_SECONDS } from './error-body.js';

const BY_STATUS: Record<number, ErrorCode> = {
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  503: 'SERVICE_UNAVAILABLE',
};

/** Framework errors (bad JSON, unknown route, ...) mapped onto contract codes. */
function fromHttpException(e: HttpException): AppError {
  const status = e.getStatus();
  if (status >= 500) {
    return status === 503
      ? serviceUnavailable('BUSY')
      : new AppError('INTERNAL_ERROR', undefined, status);
  }
  const code = BY_STATUS[status];
  if (code !== undefined) return new AppError(code, undefined, status);
  // 400, 405, 413, 415, ...: the request itself is wrong.
  return new AppError('VALIDATION_FAILED', { fields: [{ path: 'body', rule: 'invalid' }] }, status);
}

export function toAppError(e: unknown): AppError {
  if (e instanceof AppError) return e;
  const outage = classifyDbError(e);
  if (outage !== null) return serviceUnavailable(outage);
  if (e instanceof HttpException) return fromHttpException(e);
  return new AppError('INTERNAL_ERROR');
}

@Catch()
export class ErrorFilter implements ExceptionFilter {
  constructor(@Inject(JsonLogger) private readonly logger: JsonLogger) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    if (host.getType() !== 'http') throw exception;
    const res = host.switchToHttp().getResponse<Response>();
    const err = toAppError(exception);

    if (err.code === 'SERVICE_UNAVAILABLE') {
      // Metric-style line for the outage alerting (TC-136); reason only, no data.
      // tahub-ops reads the first two as log-based metrics; BUSY is neither.
      const reason = err.details?.reason;
      const line =
        reason === 'DATABASE_QUOTA'
          ? 'db_quota_suspended'
          : reason === 'DATABASE_UNAVAILABLE'
            ? 'db_unavailable'
            : 'service_unavailable';
      this.logger.warn(line, { reason });
    } else if (err.status >= 500) {
      this.logger.error('unhandled error', { err: exception });
    }

    if (res.headersSent) return;
    if (err.status === 503) res.setHeader('Retry-After', String(RETRY_AFTER_SECONDS));
    res.status(err.status).json(errorBody(err.code, currentRequest()?.requestId, err.details));
  }
}
