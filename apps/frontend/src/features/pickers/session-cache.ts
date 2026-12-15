'use client';
// T-031: catalogue data (value lists, provinces, positions) is loaded once per app session
// (INT-010.0 / INT-010.1 are `ambient`, R2-01) and shared by every picker. It is kept in memory only
// (no browser storage), so a reload or sign-out (a full-page move) starts again. A failed load is
// not cached: "Try again" (or the next picker that opens) loads it again.
import { useEffect, useSyncExternalStore } from 'react';
import {
  loadWithOneRetry,
  realSleep,
  type Loader,
  type QueryState,
  type Sleep,
} from '@/shell/api/useApiQuery';

export type SessionCache<T> = {
  /** Starts the load unless it is loading or loaded. */
  load: () => void;
  getState: () => QueryState<T> | { status: 'idle' };
  subscribe: (listener: () => void) => () => void;
  /** After an Admin change (T-030): the saved data replaces the cached data, without a reload. */
  update: (change: (data: T) => T) => void;
  /** Tests only: forget the data and use this sleep for the 503 retry. */
  reset: (options?: { sleep?: Sleep }) => void;
};

export function createSessionCache<T>(loader: Loader<T>): SessionCache<T> {
  let state: QueryState<T> | { status: 'idle' } = { status: 'idle' };
  let sleep: Sleep = realSleep;
  let generation = 0;
  const listeners = new Set<() => void>();
  const set = (next: typeof state) => {
    state = next;
    for (const l of listeners) l();
  };
  return {
    load() {
      if (state.status !== 'idle' && state.status !== 'error') return;
      const mine = ++generation;
      set({ status: 'loading' });
      void loadWithOneRetry(loader, {
        sleep,
        onUnavailable: (s) => {
          if (mine === generation) set({ status: 'unavailable', retryAfterSeconds: s });
        },
      }).then((outcome) => {
        if (mine !== generation) return;
        set(
          outcome.ok
            ? { status: 'success', data: outcome.data }
            : { status: 'error', failure: outcome.failure },
        );
      });
    },
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    update(change) {
      if (state.status === 'success') set({ status: 'success', data: change(state.data) });
    },
    reset(options = {}) {
      generation++;
      sleep = options.sleep ?? realSleep;
      set({ status: 'idle' });
    },
  };
}

/** The cache's state; starts the load when the component mounts (a picker or form opening). */
export function useSessionCache<T>(cache: SessionCache<T>): {
  state: QueryState<T>;
  retry: () => void;
} {
  const raw = useSyncExternalStore(cache.subscribe, cache.getState, cache.getState);
  useEffect(() => {
    cache.load();
  }, [cache]);
  const state: QueryState<T> = raw.status === 'idle' ? { status: 'loading' } : raw;
  return { state, retry: cache.load };
}
