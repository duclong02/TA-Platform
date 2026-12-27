// TC-124: the alert levels and "one mail per level and period".
import { dueLevel, markSent, parseAlertState } from './quota.js';

describe('quota levels', () => {
  const due = (used: number, sent: Record<string, string> = {}, scope = 'p1') =>
    dueLevel({ used, limit: 1000, levels: [70, 90, 100], sent, id: 'egress', scope });

  it('TC-124 fires at exactly 70%, 90% and 100%, the highest one reached', () => {
    expect(due(699)).toBeUndefined();
    expect(due(700)).toBe(70);
    expect(due(899)).toBe(70);
    expect(due(900)).toBe(90);
    expect(due(1000)).toBe(100);
    expect(due(5000)).toBe(100);
  });

  it('TC-124 once per level and period; a jump marks the levels below as sent', () => {
    const sent: Record<string, string> = {};
    markSent(sent, 'egress', [70, 90, 100], 90, 'p1');
    expect(due(720, sent)).toBeUndefined();
    expect(due(950, sent)).toBeUndefined();
    expect(due(1000, sent)).toBe(100);
    expect(due(700, sent, 'p2')).toBe(70);
  });

  it('keeps the levels of one figure apart from another', () => {
    const sent = { 'egress:70': 'p1' };
    expect(
      dueLevel({ used: 70, limit: 100, levels: [70], sent, id: 'cu_hours', scope: 'p1' }),
    ).toBe(70);
  });

  it('reads a state file, and starts over from one that cannot be read', () => {
    const state = {
      sent: { 'egress:70': 'p1' },
      lastRecipientRefreshDate: '2026-12-10',
      counters: { dbBytes: 1, storageBytes: 2 },
    };
    expect(parseAlertState(JSON.stringify(state))).toEqual(state);
    for (const bad of [null, '', 'x', '[]', '{"sent":3}'])
      expect(parseAlertState(bad)).toEqual({ sent: {} });
  });
});
