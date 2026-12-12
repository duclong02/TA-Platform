import type { components } from '@tahub/contracts';

export type ApiErrorBody = components['schemas']['Error'];

/** Why a call did not give data: an HTTP error from the API, or no answer at all. */
export type ApiFailure =
  | { kind: 'http'; status: number; body?: ApiErrorBody; retryAfterSeconds?: number }
  | { kind: 'network' };

/** FE-020 AC7: the backend says 60 s in M1; used when the header is missing or unreadable. */
export const DEFAULT_RETRY_AFTER_SECONDS = 60;

function isErrorBody(value: unknown): value is ApiErrorBody {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.code === 'string' &&
    typeof v.message_vi === 'string' &&
    typeof v.message_en === 'string'
  );
}

function parseRetryAfter(header: string | null): number {
  if (header === null) return DEFAULT_RETRY_AFTER_SECONDS;
  const n = Number(header.trim());
  return Number.isInteger(n) && n >= 1 ? n : DEFAULT_RETRY_AFTER_SECONDS;
}

export function httpFailure(response: Response, error: unknown): ApiFailure {
  const failure: ApiFailure = { kind: 'http', status: response.status };
  if (isErrorBody(error)) failure.body = error;
  if (response.status === 503) {
    failure.retryAfterSeconds = parseRetryAfter(response.headers.get('Retry-After'));
  }
  return failure;
}

export const isServiceUnavailable = (f: ApiFailure): boolean =>
  f.kind === 'http' && f.status === 503;
export const isForbidden = (f: ApiFailure): boolean => f.kind === 'http' && f.status === 403;
