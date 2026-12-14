// T-013 harness unit tests: the capture-directory mail reader, the cross-worker lock, the sign-in
// link check and the catalogue language scan. No browser, no backend.
import assert from 'node:assert/strict';
import { mkdtempSync, renameSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { tokenFromLink } from '../src/api.ts';
import { languageMarkers, msg, stringsOf } from '../src/catalogue.ts';
import { APP_ORIGIN } from '../src/env.ts';
import { withLock } from '../src/lock.ts';
import { CaptureDirMailReader, linksIn } from '../src/mail.ts';

function capture(dir: string, name: string, body: object, at: Date): void {
  const tmp = join(dir, `${name}.tmp`);
  writeFileSync(tmp, JSON.stringify(body));
  utimesSync(tmp, at, at);
  renameSync(tmp, join(dir, `${name}.json`));
}

describe('CaptureDirMailReader', () => {
  it('finds the newest message for an address after `since`, ignoring unfinished files', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tahub-mail-'));
    const reader = new CaptureDirMailReader(dir);
    assert.equal(await reader.isAvailable(), true);
    const t0 = new Date('2027-01-01T00:00:00Z');
    const link = (t: string) => `${APP_ORIGIN}/sign-in/confirm#t=${t}`;
    capture(dir, 'a', { to: ['admin@example.test'], subject: 'Đăng nhập', text: link('old') }, t0);
    capture(
      dir,
      'b',
      {
        to: [{ address: 'Admin@Example.test', name: 'A' }],
        subject: 'Đăng nhập',
        html: `<a href="${link('new')}">x</a>`,
      },
      new Date(t0.getTime() + 10_000),
    );
    capture(
      dir,
      'c',
      { to: 'recruiter1@example.test', subject: 'x', text: link('other') },
      new Date(t0.getTime() + 20_000),
    );
    writeFileSync(join(dir, 'half.json'), '{"to": ['); // not complete: skipped
    writeFileSync(join(dir, 'd.tmp'), '{}'); // not renamed yet: skipped

    const got = await reader.waitForMessage({ to: 'admin@example.test', timeoutMs: 500 });
    assert.equal(got.ID, 'b.json');
    assert.deepEqual(linksIn(got, /\/sign-in\/confirm#t=/), [link('new')]);
    const old = await reader.waitForMessage({
      to: 'admin@example.test',
      subject: /Đăng/,
      timeoutMs: 500,
    });
    assert.equal(old.ID, 'b.json');
    await assert.rejects(
      reader.waitForMessage({
        to: 'admin@example.test',
        since: new Date(t0.getTime() + 15_000),
        timeoutMs: 300,
        pollMs: 50,
      }),
      /no mail to admin@example.test within 300 ms \(capture-dir/,
    );
  });

  it('expectNoMessage passes when nothing arrives and fails when a message does', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tahub-mail-'));
    const reader = new CaptureDirMailReader(dir);
    const since = new Date(Date.now() - 1000);
    await reader.expectNoMessage({ to: 'nobody@example.test', since, withinMs: 200, pollMs: 50 });
    capture(dir, 'x', { to: ['nobody@example.test'], subject: 'Đăng nhập' }, new Date());
    await assert.rejects(
      reader.expectNoMessage({ to: 'nobody@example.test', since, withinMs: 200, pollMs: 50 }),
      /unexpected mail to nobody@example.test/,
    );
  });

  it('reports a missing directory as unavailable with a clear error', async () => {
    const reader = new CaptureDirMailReader(join(tmpdir(), 'tahub-mail-does-not-exist-x'));
    assert.equal(await reader.isAvailable(), false);
    assert.deepEqual(await reader.list(), []);
    await assert.rejects(reader.requireAvailable(), /mail source not reachable \(capture-dir/);
  });
});

describe('withLock', () => {
  it('runs holders of the same name one at a time, and different names in parallel', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tahub-lock-'));
    const order: string[] = [];
    const hold = (name: string, tag: string) =>
      withLock(
        name,
        async () => {
          order.push(`${tag}+`);
          await new Promise((r) => setTimeout(r, 60));
          order.push(`${tag}-`);
        },
        { dir, pollMs: 5 },
      );
    await Promise.all([hold('admin@example.test', 'a'), hold('admin@example.test', 'b')]);
    assert.ok(
      order.join() === 'a+,a-,b+,b-' || order.join() === 'b+,b-,a+,a-',
      `serialised: ${order.join()}`,
    );
    order.length = 0;
    await Promise.all([hold('x@example.test', 'x'), hold('y@example.test', 'y')]);
    assert.deepEqual(order.slice(0, 2).sort(), ['x+', 'y+']);
  });

  it('releases the lock when the holder throws', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tahub-lock-'));
    await assert.rejects(
      withLock('n', () => Promise.reject(new Error('boom')), { dir }),
      /boom/,
    );
    assert.equal(await withLock('n', () => Promise.resolve(7), { dir, timeoutMs: 200 }), 7);
  });
});

describe('tokenFromLink (ADR-0015 link shape)', () => {
  it('accepts <app origin>/sign-in/confirm#t=<token> only', () => {
    assert.equal(tokenFromLink(`${APP_ORIGIN}/sign-in/confirm#t=abc123`), 'abc123');
    assert.throws(
      () => tokenFromLink('http://evil.example.test/sign-in/confirm#t=abc'),
      /not the app origin/,
    );
    assert.throws(() => tokenFromLink(`${APP_ORIGIN}/sign-in/confirm?t=abc`), /#t=<token>/);
    assert.throws(() => tokenFromLink(`${APP_ORIGIN}/auth/verify#t=abc`), /#t=<token>/);
  });
});

describe('catalogue language scan (TC-021)', () => {
  it('finds catalogue strings of one language and ignores those shared by both', () => {
    const viSignOut = msg('vi', 'header.signOut');
    const enSignOut = msg('en', 'header.signOut');
    assert.deepEqual(stringsOf('vi', `TA Talent Hub ${enSignOut} English Tiếng Việt`), []);
    assert.ok(stringsOf('vi', `TA Talent Hub ${viSignOut}`).includes(viSignOut));
    assert.ok(!languageMarkers('vi').includes('TA Talent Hub'));
    assert.ok(!languageMarkers('en').includes('English'));
  });
});
