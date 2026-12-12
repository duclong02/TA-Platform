'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { httpFailure, isServiceUnavailable, type ApiFailure } from './failure';

export type ApiResult<T> = { data?: T; error?: unknown; response: Response };
export type Loader<T> = () => Promise<ApiResult<T>>;
export type Outcome<T> = { ok: true; data: T } | { ok: false; failure: ApiFailure };

export type QueryState<T> =
  | { status: 'loading' }
  | { status: 'success'; data: T }
  /** 503: banner shown, one automatic retry after Retry-After (FE-020 AC7). */
  | { status: 'unavailable'; retryAfterSeconds: number }
  | { status: 'error'; failure: ApiFailure };

export type Sleep = (seconds: number) => Promise<void>;
export const realSleep: Sleep = (seconds) =>
  new Promise((resolve) => setTimeout(resolve, seconds * 1000));

export async function runOnce<T>(load: Loader<T>): Promise<Outcome<T>> {
  try {
    const { data, error, response } = await load();
    if (response.ok) return { ok: true, data: data as T };
    return { ok: false, failure: httpFailure(response, error) };
  } catch {
    return { ok: false, failure: { kind: 'network' } };
  }
}

/**
 * FE-020 AC7: on a 503, report it, wait `Retry-After` seconds and retry once. A second failure of
 * any kind is returned as is (the screen then shows the error with "Try again").
 */
export async function loadWithOneRetry<T>(
  load: Loader<T>,
  { sleep = realSleep, onUnavailable }: { sleep?: Sleep; onUnavailable?: (s: number) => void } = {},
): Promise<Outcome<T>> {
  const first = await runOnce(load);
  if (first.ok || !isServiceUnavailable(first.failure)) return first;
  const wait = first.failure.kind === 'http' ? (first.failure.retryAfterSeconds ?? 60) : 60;
  onUnavailable?.(wait);
  await sleep(wait);
  return runOnce(load);
}

/** Loads data on mount with the loading / error / 503 states every screen needs. */
export function useApiQuery<T>(load: Loader<T>, options: { sleep?: Sleep } = {}) {
  const [state, setState] = useState<QueryState<T>>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const loadRef = useRef(load);
  const sleepRef = useRef(options.sleep);
  useEffect(() => {
    loadRef.current = load;
    sleepRef.current = options.sleep;
  });

  useEffect(() => {
    let cancelled = false;
    setState({ status: 'loading' });
    void loadWithOneRetry(() => loadRef.current(), {
      sleep: sleepRef.current,
      onUnavailable: (s) => {
        if (!cancelled) setState({ status: 'unavailable', retryAfterSeconds: s });
      },
    }).then((outcome) => {
      if (cancelled) return;
      setState(
        outcome.ok
          ? { status: 'success', data: outcome.data }
          : { status: 'error', failure: outcome.failure },
      );
    });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { state, retry };
}
