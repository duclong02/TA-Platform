// The alert decisions of tahub-ops and what it remembers between runs
// (`ops/alert-state.json`, so that an hourly run needs no database; ADR-0012 round 3).

export interface OutageState {
  /** End of the newest metric point seen. */
  lastSignalAt: string;
  /** A quota signal was among them (a full disk lets reads through, so a read proves nothing). */
  quota: boolean;
  notified: boolean;
  over: boolean;
}

export interface AlertState {
  /** `<id>:<level>` -> the period (or day) it was last mailed for. */
  sent: Record<string, string>;
  /** ICT date of the last successful daily database read. */
  lastRecipientRefreshDate?: string;
  /** The notification channels still have to be brought to the cached list. */
  slotSyncPending?: boolean;
  /** From `usage_counters`, as of the last daily database read. */
  counters?: { dbBytes: number; storageBytes: number };
  outage?: OutageState;
}

export function parseAlertState(json: string | null): AlertState {
  try {
    const o = JSON.parse(json ?? '') as AlertState;
    if (typeof o.sent === 'object' && o.sent !== null && !Array.isArray(o.sent)) return o;
  } catch {
    // Start over: the worst case is one repeated mail.
  }
  return { sent: {} };
}

/** The highest level reached that was not mailed for this scope. Integer comparison: 70% is 70%. */
export function dueLevel(p: {
  used: number;
  limit: number;
  levels: readonly number[];
  sent: Record<string, string>;
  id: string;
  scope: string;
}): number | undefined {
  const reached = p.levels.filter((l) => p.used * 100 >= l * p.limit);
  if (reached.length === 0) return undefined;
  const level = Math.max(...reached);
  return p.sent[`${p.id}:${level}`] === p.scope ? undefined : level;
}

export function markSent(
  sent: Record<string, string>,
  id: string,
  levels: readonly number[],
  level: number,
  scope: string,
): void {
  for (const l of levels) if (l <= level) sent[`${id}:${l}`] = scope;
}
