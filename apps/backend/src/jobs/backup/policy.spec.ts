// T-053: the nightly decisions of ADR-0012 as pure rules. The black-box runs are in
// tests/e2e/integration/backup.test.ts; here are the exact boundaries they cannot reach
// (TC-138 (g): exactly 90% and 100%) and the calendar arithmetic of TC-151 (h).
import {
  ageDays,
  dumpsToDelete,
  egressDecision,
  isDeletionPending,
  monthToDateTransfer,
  parseNeonUsage,
} from './policy.js';

const LIMIT = 5 * 1024 ** 3;
const at = (iso: string): Date => new Date(iso);

describe('TC-138 egress decision (Q-057, Q-058)', () => {
  const exactly = (percent: number): number => (LIMIT * percent) / 100;

  it('dumps up to and including exactly 90%, whether or not a deletion is pending', () => {
    expect(egressDecision(0, LIMIT, false)).toBe('dump');
    expect(egressDecision(exactly(90), LIMIT, false)).toBe('dump');
    expect(egressDecision(exactly(90), LIMIT, true)).toBe('dump');
  });

  it('skips one byte above 90% when nothing is pending', () => {
    expect(egressDecision(exactly(90) + 1, LIMIT, false)).toBe('skip');
  });

  it('forces a pending deletion up to and including exactly 100%, and skips one byte above', () => {
    expect(egressDecision(exactly(90) + 1, LIMIT, true)).toBe('forced_dump');
    expect(egressDecision(LIMIT, LIMIT, true)).toBe('forced_dump');
    expect(egressDecision(LIMIT + 1, LIMIT, true)).toBe('skip');
    expect(egressDecision(LIMIT, LIMIT, false)).toBe('skip');
  });
});

describe('TC-138 month-to-date Neon transfer', () => {
  const now = at('2026-12-19T19:05:00Z');
  const reading = {
    readAt: at('2026-12-19T18:55:00Z'),
    dataTransferBytes: 1000,
    periodEnd: at('2027-01-01T00:00:00Z'),
  };
  const dumps = [
    { startedAt: at('2026-11-30T19:00:00Z'), rawBytes: 1 },
    { startedAt: at('2026-12-05T19:00:00Z'), rawBytes: 10 },
    { startedAt: at('2026-12-19T10:00:00Z'), rawBytes: 100 },
  ];

  it('takes a reading of at most 3 hours as it is', () => {
    expect(monthToDateTransfer(reading, dumps, now)).toBe(1000);
    const threeHours = { ...reading, readAt: at('2026-12-19T16:05:00Z') };
    expect(monthToDateTransfer(threeHours, dumps, now)).toBe(1000);
  });

  it('adds every real dump taken since a stale reading', () => {
    const stale = { ...reading, readAt: at('2026-12-05T00:00:00Z') };
    expect(monthToDateTransfer(stale, dumps, now)).toBe(1000 + 10 + 100);
  });

  it('starts from zero when the period of the reading has ended', () => {
    const old = {
      readAt: at('2026-11-30T23:00:00Z'),
      dataTransferBytes: 9_999,
      periodEnd: at('2026-12-01T00:00:00Z'),
    };
    expect(monthToDateTransfer(old, dumps, now)).toBe(110);
  });

  it('without any reading counts the dumps of this calendar month', () => {
    expect(monthToDateTransfer(undefined, dumps, now)).toBe(110);
  });

  it('reads the numbers of ops/neon-usage.json and rejects anything else', () => {
    const json = JSON.stringify({
      readAt: '2026-12-19T18:55:00Z',
      dataTransferBytes: 1000,
      computeTimeSeconds: 3600,
      periodStart: '2026-12-01T00:00:00Z',
      periodEnd: '2027-01-01T00:00:00Z',
    });
    expect(parseNeonUsage(json)).toEqual(reading);
    for (const bad of [null, '', 'not json', '[]', '{}', '{"readAt":"x","dataTransferBytes":1}'])
      expect(parseNeonUsage(bad)).toBeUndefined();
    expect(parseNeonUsage(json.replace('1000', '-1'))).toBeUndefined();
  });
});

describe('TC-151 pending deletion', () => {
  const oldest = at('2026-12-02T19:05:00Z');

  it('is pending only when a deletion is newer than the start of the oldest kept dump', () => {
    expect(isDeletionPending(oldest, at('2026-12-07T07:00:00Z'))).toBe(true);
    expect(isDeletionPending(oldest, at('2026-11-30T05:00:00Z'))).toBe(false);
    expect(isDeletionPending(oldest, undefined)).toBe(false);
    expect(isDeletionPending(undefined, at('2026-12-07T07:00:00Z'))).toBe(false);
  });

  it('counts a deletion that was still committing when the dump started (60 s slack)', () => {
    expect(isDeletionPending(oldest, at('2026-12-02T19:04:30Z'))).toBe(true);
    expect(isDeletionPending(oldest, at('2026-12-02T19:03:59Z'))).toBe(false);
  });
});

describe('TC-098 TC-151 retention (BE-045 AC1, AC4)', () => {
  const days = (...n: number[]): string[] => n.map((d) => `2026-12-${String(d).padStart(2, '0')}`);

  it('keeps the 7 newest when nothing is pending, however old they are', () => {
    expect(dumpsToDelete(days(1, 2, 3, 4, 5, 6, 7, 8), '2026-12-08', false)).toEqual(days(1));
    expect(dumpsToDelete(days(1, 2, 20), '2026-12-20', false)).toEqual([]);
  });

  it('deletes every dump 7 days old or older while a deletion is pending', () => {
    expect(dumpsToDelete(days(1, 2, 3, 10), '2026-12-10', true)).toEqual(days(1, 2, 3));
    expect(dumpsToDelete(days(3, 4, 10), '2026-12-10', true)).toEqual(days(3));
  });

  it('never leaves more than 7 files, also when the pending rule alone would', () => {
    // Dates after the run date (a date override on staging) have no age.
    expect(dumpsToDelete(days(10, 11, 12, 13, 14, 15, 16, 17), '2026-12-10', true)).toEqual(
      days(10),
    );
  });

  it('counts calendar days across months', () => {
    expect(ageDays('2027-01-03', '2026-12-27')).toBe(7);
    expect(ageDays('2027-01-03', '2026-12-28')).toBe(6);
  });
});
