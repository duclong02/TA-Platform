// The fixed email channel slots tahub-admin-01..10 (infra/gcp/90-budget.sh; 01-05 are on the
// budget, all ten on every alert policy). tahub-ops only sets a slot's address or disables an
// unused slot (ADR-0012 round 3): no channel is created or deleted.
import type { Channel, CloudMonitoring } from './cloud-monitoring.js';

export type ChannelApi = Pick<CloudMonitoring, 'listChannels' | 'updateChannel'>;

const SLOT = /^tahub-admin-(0[1-9]|10)$/;

/**
 * The Admins take the first slots, so that with at most five of them all are on the budget; an
 * Admin already in one of those slots stays there. Returns how many slots exist.
 */
export async function syncSlots(
  api: ChannelApi,
  emails: readonly string[],
): Promise<{ slots: number; changed: number }> {
  const slots = (await api.listChannels())
    .filter((c) => c.type === 'email' && SLOT.test(c.displayName ?? ''))
    .sort((a, b) => ((a.displayName as string) < (b.displayName as string) ? -1 : 1));
  const wanted = new Map(emails.map((e) => [e.toLowerCase(), e]));
  const used = Math.min(wanted.size, slots.length);
  const holds = (c: Channel): string => (c.labels?.email_address ?? '').toLowerCase();

  const assigned = new Map<Channel, string>();
  for (const c of slots.slice(0, used)) {
    const email = wanted.get(holds(c));
    if (email !== undefined) {
      assigned.set(c, email);
      wanted.delete(holds(c));
    }
  }
  const rest = wanted.values();

  let changed = 0;
  let failure: unknown;
  const update = async (...args: Parameters<ChannelApi['updateChannel']>): Promise<void> => {
    try {
      await api.updateChannel(...args);
      changed += 1;
    } catch (e) {
      failure ??= e;
    }
  };
  for (const [i, c] of slots.entries()) {
    if (i >= used) {
      if (c.enabled !== false) await update(c.name, ['enabled'], { enabled: false });
      continue;
    }
    const email = assigned.get(c) ?? (rest.next().value as string);
    if (holds(c) !== email.toLowerCase() || c.enabled !== true)
      await update(c.name, ['labels', 'enabled'], {
        labels: { email_address: email },
        enabled: true,
      });
  }
  if (failure !== undefined) throw failure;
  return { slots: slots.length, changed };
}
