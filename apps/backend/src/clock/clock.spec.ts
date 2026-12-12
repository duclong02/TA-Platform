import { SystemClock, TestClock } from './clock.js';
import {
  billingMonthIct,
  ictDate,
  isLinkExpired,
  isParseItemStuck,
  parseBudgetMs,
  sessionEndsAt,
  signedUrlExpiresAt,
  uploadExpiresAt,
  isBackupDumpExpired,
} from './time-rules.js';

const budget = { baseMs: 30_000, perPageMs: 6_000, maxMs: 110_000 };

describe('Clock', () => {
  it('SystemClock follows the wall clock', () => {
    const before = Date.now();
    const t = new SystemClock().now().getTime();
    expect(t).toBeGreaterThanOrEqual(before);
    expect(t).toBeLessThanOrEqual(Date.now());
  });

  it('TestClock is frozen until moved, and can be set, advanced and reset', () => {
    const real = Date.now();
    const c = new TestClock(new Date('2026-12-12T00:00:00Z'));
    expect(c.now().toISOString()).toBe('2026-12-12T00:00:00.000Z');
    c.advance(90_000);
    expect(c.now().toISOString()).toBe('2026-12-12T00:01:30.000Z');
    c.set(new Date('2027-01-01T00:00:00Z'));
    expect(c.now().toISOString()).toBe('2027-01-01T00:00:00.000Z');
    c.reset();
    expect(Math.abs(c.now().getTime() - real)).toBeLessThan(5_000);
  });

  it('now() returns copies, so callers cannot move the clock', () => {
    const c = new TestClock(new Date('2026-12-12T00:00:00Z'));
    c.now().setFullYear(1999);
    expect(c.now().getUTCFullYear()).toBe(2026);
  });
});

describe('time rules follow the injected clock', () => {
  const clock = new TestClock(new Date('2026-12-12T03:00:00Z')); // 10:00 ICT

  it('sign-in link: single use, valid 1 hour (INT-001.3)', () => {
    clock.set(new Date('2026-12-12T03:00:00Z'));
    const issued = clock.now();
    expect(isLinkExpired(issued, clock)).toBe(false);
    clock.advance(59 * 60_000 + 59_000);
    expect(isLinkExpired(issued, clock)).toBe(false);
    clock.advance(1_000);
    expect(isLinkExpired(issued, clock)).toBe(true);
  });

  it('session ends at the earlier of 23:59:59 Asia/Ho_Chi_Minh and 12 h after sign-in', () => {
    // 10:00 ICT -> +12 h = 22:00 ICT, earlier than 23:59:59
    expect(sessionEndsAt(new Date('2026-12-12T03:00:00Z')).toISOString()).toBe(
      '2026-12-12T15:00:00.000Z',
    );
    // 16:00 ICT -> +12 h would be 04:00 next day; 23:59:59 ICT wins
    expect(sessionEndsAt(new Date('2026-12-12T09:00:00Z')).toISOString()).toBe(
      '2026-12-12T16:59:59.000Z',
    );
    // 23:30 ICT (16:30Z) -> 23:59:59 ICT
    expect(sessionEndsAt(new Date('2026-12-12T16:30:00Z')).toISOString()).toBe(
      '2026-12-12T16:59:59.000Z',
    );
  });

  it('parse item stuck after PARSE_STUCK_TIMEOUT_MS in PROCESSING (BE-032, 5-min rule)', () => {
    clock.set(new Date('2026-12-12T03:00:00Z'));
    const started = clock.now();
    clock.advance(5 * 60_000 - 1);
    expect(isParseItemStuck(started, clock, 5 * 60_000)).toBe(false);
    clock.advance(1);
    expect(isParseItemStuck(started, clock, 5 * 60_000)).toBe(true);
    expect(isParseItemStuck(started, clock, 10 * 60_000)).toBe(false);
  });

  it('upload expiry is UPLOAD_EXPIRY_H hours after creation', () => {
    clock.set(new Date('2026-12-12T03:00:00Z'));
    expect(uploadExpiresAt(clock, 24).toISOString()).toBe('2026-12-13T03:00:00.000Z');
    expect(uploadExpiresAt(clock, 1).toISOString()).toBe('2026-12-12T04:00:00.000Z');
  });

  it('signed URL expiry follows the clock and the configured TTL', () => {
    clock.set(new Date('2026-12-12T03:00:00Z'));
    expect(signedUrlExpiresAt(clock, 600).toISOString()).toBe('2026-12-12T03:10:00.000Z');
    clock.advance(60_000);
    expect(signedUrlExpiresAt(clock, 300).toISOString()).toBe('2026-12-12T03:06:00.000Z');
  });

  it('parse budget is min(base + perPage x pages, max) (BE-031, TC-068)', () => {
    expect(parseBudgetMs(3, budget)).toBe(48_000);
    expect(parseBudgetMs(20, budget)).toBe(110_000);
    expect(parseBudgetMs(0, budget)).toBe(30_000);
  });

  it('ICT calendar date and billing month come from the clock (backup retention, alert periods)', () => {
    clock.set(new Date('2026-12-12T17:30:00Z')); // 00:30 ICT on the 13th
    expect(ictDate(clock)).toBe('2026-12-13');
    clock.set(new Date('2026-12-31T17:00:00Z')); // 00:00 ICT on 1 Jan
    expect(ictDate(clock)).toBe('2027-01-01');
    expect(billingMonthIct(clock)).toBe('2027-01');
  });

  it('backup dump retention by ICT calendar date: run date - dump date >= 7 days (BE-045 AC4)', () => {
    clock.set(new Date('2026-12-12T20:00:00Z')); // 13 Dec ICT
    expect(isBackupDumpExpired('2026-12-07', clock)).toBe(false); // 6 days old
    expect(isBackupDumpExpired('2026-12-06', clock)).toBe(true); // 7 days old
    expect(isBackupDumpExpired('2026-11-29', clock)).toBe(true);
    clock.advance(21 * 3_600_000); // 01:00 ICT on the 14th: the 7-day line moves
    expect(isBackupDumpExpired('2026-12-07', clock)).toBe(true);
  });
});
