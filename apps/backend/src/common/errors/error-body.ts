import type { ErrorCode } from '../contract.generated.js';
import { ERROR_MESSAGES } from '../i18n/messages.js';

/** Every 503 carries Retry-After: 60 in M1 (contract `ServiceUnavailable`, FE-020 AC7). */
export const RETRY_AFTER_SECONDS = 60;

export interface ErrorBody {
  code: ErrorCode;
  message_vi: string;
  message_en: string;
  details?: Record<string, unknown>;
  requestId?: string;
}

/** The contract's `Error` object for a code, from the VI/EN catalogue. */
export function errorBody(
  code: ErrorCode,
  requestId: string | undefined,
  details?: Record<string, unknown>,
): ErrorBody {
  const m = ERROR_MESSAGES[code];
  return {
    code,
    message_vi: m.vi,
    message_en: m.en,
    ...(details === undefined ? {} : { details }),
    ...(requestId === undefined ? {} : { requestId }),
  };
}
