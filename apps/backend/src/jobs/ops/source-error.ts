/**
 * A reading from an outside service that could not be had. The code is safe to log and to show:
 * never a response body, a URL or a credential.
 */
export class SourceError extends Error {
  constructor(readonly code: string) {
    super(`source failed: ${code}`);
    this.name = 'SourceError';
  }
}

const TIMEOUT_MS = 15_000;

/** One JSON call with a time limit; every failure is a SourceError. */
export async function getJson(
  fetchFn: typeof fetch,
  url: string,
  init: RequestInit = {},
): Promise<unknown> {
  let res: Response;
  try {
    res = await fetchFn(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new SourceError('network');
  }
  if (!res.ok) {
    await res.body?.cancel();
    throw new SourceError(`HTTP_${res.status}`);
  }
  try {
    return await res.json();
  } catch {
    throw new SourceError('unusable');
  }
}
