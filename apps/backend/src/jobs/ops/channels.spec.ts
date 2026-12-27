// TC-140 (BE-044 AC3, Q-048, Q-049): the fixed slots tahub-admin-01..10 follow the active Admins.
// The fake keeps the channels as the real API would and records every update.
import { syncSlots } from './channels.js';
import type { Channel, ChannelChange } from './cloud-monitoring.js';

const slot = (n: number, email?: string): Channel => ({
  name: `projects/tahub-ci/notificationChannels/${1000 + n}`,
  type: 'email',
  displayName: `tahub-admin-${String(n).padStart(2, '0')}`,
  labels: { email_address: email ?? 'unused@example.invalid' },
  enabled: email !== undefined,
});

const admins = (...names: string[]): string[] => names.map((n) => `${n}@example.test`);

class Channels {
  updates: { name: string; mask: string[]; change: ChannelChange }[] = [];
  constructor(readonly list: Channel[]) {}
  listChannels = async (): Promise<Channel[]> => this.list.map((c) => ({ ...c }));
  updateChannel = async (name: string, mask: string[], change: ChannelChange): Promise<void> => {
    this.updates.push({ name, mask, change });
    Object.assign(this.list.find((c) => c.name === name) as Channel, change);
  };
  /** Enabled slot number -> address name. */
  enabled(): Record<string, string> {
    return Object.fromEntries(
      this.list
        .filter((c) => c.enabled && c.displayName?.startsWith('tahub-admin-'))
        .map((c) => [c.displayName?.slice(-2), c.labels?.email_address?.split('@')[0]]),
    );
  }
}

const initial = (): Channels =>
  new Channels(
    Array.from({ length: 10 }, (_, i) => slot(i + 1, i < 3 ? `a${i + 1}@example.test` : undefined)),
  );

describe('syncSlots', () => {
  it('TC-140 re-points or disables the slots of users who are no longer active Admins', async () => {
    const api = initial();
    await syncSlots(api, admins('a1', 'a4'));
    expect(api.enabled()).toEqual({ '01': 'a1', '02': 'a4' });
    expect(api.updates.map((u) => u.name.slice(-4))).toEqual(['1002', '1003']);
  });

  it('TC-140 makes no update call when nothing changed', async () => {
    const api = initial();
    await syncSlots(api, admins('a1', 'a2', 'a3'));
    expect(api.updates).toEqual([]);
  });

  it('TC-140 keeps every Admin on the budget slots 01-05 while there are at most five', async () => {
    const api = initial();
    await syncSlots(api, admins('a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7'));
    expect(Object.keys(api.enabled())).toHaveLength(7);
    await syncSlots(api, admins('a6', 'a7'));
    expect(Object.keys(api.enabled()).sort()).toEqual(['01', '02']);
    expect(Object.values(api.enabled()).sort()).toEqual(['a6', 'a7']);
  });

  it('TC-140 enables ten of eleven and reports the number of slots', async () => {
    const api = initial();
    const eleven = admins(...Array.from({ length: 11 }, (_, i) => `a${i + 1}`));
    expect(await syncSlots(api, eleven)).toMatchObject({ slots: 10 });
    expect(Object.keys(api.enabled())).toHaveLength(10);
  });

  it('TC-140 only updates existing slots, and leaves other channels alone', async () => {
    const api = initial();
    api.list.push({
      name: 'projects/tahub-ci/notificationChannels/1',
      type: 'email',
      displayName: 'somebody else',
      labels: { email_address: 'other@example.test' },
      enabled: true,
    });
    await syncSlots(api, []);
    expect(api.enabled()).toEqual({});
    expect(api.list).toHaveLength(11);
    expect(api.list.at(-1)?.enabled).toBe(true);
    expect(api.updates.every((u) => u.mask.join() === 'enabled')).toBe(true);
  });

  it('compares addresses without case and repairs a slot that was switched off', async () => {
    const api = initial();
    (api.list[0] as Channel).labels = { email_address: 'A1@Example.test' };
    (api.list[1] as Channel).enabled = false;
    await syncSlots(api, admins('a1', 'a2', 'a3'));
    expect(api.updates.map((u) => u.name.slice(-4))).toEqual(['1002']);
  });

  it('tries every slot and then fails when an update is refused', async () => {
    const api = initial();
    let calls = 0;
    api.updateChannel = async () => {
      calls += 1;
      throw new Error('refused');
    };
    await expect(syncSlots(api, admins('b1'))).rejects.toThrow('refused');
    expect(calls).toBe(3);
  });
});
