import type { ErrorCode } from '../contract.generated.js';

/** HTTP status of each code, as the contract's responses list them (a handler may override). */
export const DEFAULT_STATUS: Readonly<Record<ErrorCode, number>> = {
  VALIDATION_FAILED: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  LINK_INVALID: 401,
  EMAIL_ALREADY_EXISTS: 409,
  LAST_ADMIN: 409,
  VERSION_CONFLICT: 409,
  DUPLICATE_DECISION_REQUIRED: 409,
  INVALID_STATE: 409,
  VALUE_IN_USE: 409,
  UPLOAD_TYPE_NOT_ALLOWED: 400,
  UPLOAD_TOO_LARGE: 400,
  TOO_MANY_PAGES: 400,
  UPLOAD_INCOMPLETE: 400,
  UPLOAD_EXPIRED: 400,
  IMAGE_TOO_LARGE: 400,
  UPLOAD_UNREADABLE: 400,
  SERVICE_UNAVAILABLE: 503,
  INTERNAL_ERROR: 500,
};

/**
 * The one error type handlers throw. The global filter turns it into the contract's `Error` body.
 * `details` must never hold personal data that is not already the caller's own input.
 */
export class AppError extends Error {
  readonly status: number;
  constructor(
    readonly code: ErrorCode,
    readonly details?: Record<string, unknown>,
    status?: number,
  ) {
    super(code);
    this.name = 'AppError';
    this.status = status ?? DEFAULT_STATUS[code];
  }
}
