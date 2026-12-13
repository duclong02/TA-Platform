// Harness self-tests (T-011), no browser: `pnpm --filter @tahub/e2e test`.
// The Mailpit reader and the clock client run against a small in-process fake of each HTTP API.
// (Mailpit itself is not available in this environment; the fake follows its /api/v1 shapes.)
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { TestClock } from '../src/clock.ts';
import { MailpitClient, linksIn, type MailMessage } from '../src/mailpit.ts';
import { checkRequestOrigin as checkOriginOf } from '../src/origin.ts';

type Handler = (req: IncomingMessage, res: ServerResponse, body: string) => void;

async function serve(handler: Handler): Promise<{ server: Server; url: string }> {
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c: Buffer) => (body += c.toString()));
    req.on('end', () => handler(req, res, body));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  return { server, url: `http://127.0.0.1:${port}` };
}

const json = (res: ServerResponse, status: number, v: unknown): void => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(v));
};

describe('MailpitClient', () => {
  const messages: MailMessage[] = [];
  let deleted = 0;
  let mailpit: { server: Server; url: string };

  before(async () => {
    mailpit = await serve((req, res) => {
      const path = new URL(req.url ?? '/', 'http://x').pathname;
      if (path === '/api/v1/info') return json(res, 200, { Version: 'fake' });
      if (path === '/api/v1/messages' && req.method === 'DELETE') {
        deleted++;
        messages.length = 0;
        return json(res, 200, 'ok');
      }
      if (path === '/api/v1/messages') {
        const list = messages.map((m) => ({
          ID: m.ID,
          Subject: m.Subject,
          To: m.To,
          From: m.From,
          Created: m.Created,
        }));
        return json(res, 200, { total: list.length, messages: list });
      }
      const m = /^\/api\/v1\/message\/(.+)$/.exec(path);
      const hit = m && messages.find((x) => x.ID === decodeURIComponent(m[1] as string));
      if (hit) return json(res, 200, hit);
      json(res, 404, { error: 'not found' });
    });
  });
  after(() => mailpit.server.close());

  const mail = (id: string, to: string, subject: string, created: string): MailMessage => ({
    ID: id,
    Subject: subject,
    To: [{ Name: '', Address: to }],
    From: { Name: 'TA Talent Hub', Address: 'no-reply@example.test' },
    Created: created,
    Text: `Mở liên kết: http://localhost:18787/auth/verify?token=${id}&x=1 (mẫu)`,
    HTML: `<a href="http://localhost:18787/auth/verify?token=${id}&amp;x=1">link</a>`,
  });

  it('reports availability, and a clear error when Mailpit is down', async () => {
    assert.equal(await new MailpitClient(mailpit.url).isAvailable(), true);
    const down = new MailpitClient('http://127.0.0.1:9');
    assert.equal(await down.isAvailable(), false);
    await assert.rejects(down.requireAvailable(), /Mailpit not reachable/);
  });

  it('waits for the newest matching message and reads its links', async () => {
    const client = new MailpitClient(`${mailpit.url}/`);
    messages.push(
      mail('old', 'admin@example.test', 'Đăng nhập', '2027-01-01T00:00:00Z'),
      mail('other', 'recruiter1@example.test', 'Đăng nhập', '2027-01-01T00:00:05Z'),
      mail('new', 'Admin@Example.test', 'Đăng nhập', '2027-01-01T00:00:10Z'),
    );
    const got = await client.waitForMessage({ to: 'admin@example.test', subject: /Đăng/ });
    assert.equal(got.ID, 'new');
    assert.deepEqual(linksIn(got, /\/auth\/verify/), [
      'http://localhost:18787/auth/verify?token=new&x=1',
    ]);
    const since = await client.waitForMessage({
      to: 'admin@example.test',
      since: new Date('2027-01-01T00:00:09Z'),
    });
    assert.equal(since.ID, 'new');
  });

  it('times out when no message matches, and deleteAll empties the box', async () => {
    const client = new MailpitClient(mailpit.url);
    await assert.rejects(
      client.waitForMessage({ to: 'nobody@example.test', timeoutMs: 300, pollMs: 50 }),
      /no mail to nobody@example.test/,
    );
    await client.deleteAll();
    assert.equal(deleted, 1);
    assert.deepEqual(await client.list(), []);
  });
});

describe('TestClock', () => {
  it('posts set/advance/reset to every origin and fails loudly when the hook is off', async () => {
    const seen: string[] = [];
    const a = await serve((req, res, body) => {
      seen.push(`a ${req.method} ${req.url} ${body}`);
      json(res, 200, { now: '2027-01-15T02:00:00.000Z' });
    });
    const b = await serve((req, res, body) => {
      seen.push(`b ${req.method} ${req.url} ${body}`);
      json(res, 200, { now: '2027-01-15T02:00:00.000Z' });
    });
    const off = await serve((_req, res) => json(res, 404, {}));
    try {
      const clock = new TestClock([a.url, b.url]);
      assert.equal(
        (await clock.set(new Date('2027-01-15T02:00:00Z'))).now,
        '2027-01-15T02:00:00.000Z',
      );
      await clock.advance(1000);
      await clock.reset();
      assert.deepEqual(seen, [
        'a POST /__test/clock {"now":"2027-01-15T02:00:00.000Z"}',
        'b POST /__test/clock {"now":"2027-01-15T02:00:00.000Z"}',
        'a POST /__test/clock {"advanceMs":1000}',
        'b POST /__test/clock {"advanceMs":1000}',
        'a POST /__test/clock {"reset":true}',
        'b POST /__test/clock {"reset":true}',
      ]);
      await assert.rejects(
        new TestClock([off.url]).reset(),
        /HTTP 404 \(is ENABLE_TEST_HOOKS=true\?\)/,
      );
    } finally {
      a.server.close();
      b.server.close();
      off.server.close();
    }
  });
});

describe('origin guard (TC-018 harness part)', () => {
  const app = 'http://localhost:18787';
  it('accepts the app origin, data/blob URLs and declared storage origins', () => {
    assert.equal(checkOriginOf(`${app}/api/v1/health`, {}, app, []), undefined);
    assert.equal(checkOriginOf('data:image/png;base64,AAAA', {}, app, []), undefined);
    assert.equal(
      checkOriginOf('https://bucket.example.test/incoming/x?sig=1', {}, app, [
        'https://bucket.example.test',
      ]),
      undefined,
    );
  });
  it('flags another origin, and any cookie sent to another origin', () => {
    assert.deepEqual(checkOriginOf('http://127.0.0.1:18080/api/v1/health', {}, app, []), {
      url: 'http://127.0.0.1:18080',
      reason: 'foreign-origin',
    });
    assert.deepEqual(
      checkOriginOf('https://bucket.example.test/x', { cookie: 'sid=1' }, app, [
        'https://bucket.example.test',
      ]),
      { url: 'https://bucket.example.test', reason: 'cookie-to-foreign-origin' },
    );
  });
});
