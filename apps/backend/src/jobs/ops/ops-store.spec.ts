// T-070: the ops bucket as tahub-ops uses it (ADR-0012 review 3: conditional PutObject with
// If-Match on the ETag read, so that the older database read never overwrites the newer one).
// R2 is reached against a recording fetch; the real bucket only on staging.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FetchFn } from '../../storage/r2-storage.js';
import { LocalOpsStore, R2OpsStore } from './ops-store.js';

const ENDPOINT = `https://${'0'.repeat(32)}.r2.cloudflarestorage.com`;

describe('LocalOpsStore', () => {
  let dir: string;
  let store: LocalOpsStore;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'tahub-ops-store-'));
    store = new LocalOpsStore(dir, 'ci-ops');
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it('reads nothing as null, then what was written with an ETag', async () => {
    expect(await store.read('alert-state.json')).toBeNull();
    expect(await store.write('alert-state.json', '{"a":1}')).toBe(true);
    expect(await store.read('alert-state.json')).toMatchObject({ text: '{"a":1}' });
  });

  it('writes only if the condition holds', async () => {
    const name = 'alert-recipients.json';
    expect(await store.write(name, 'one', { ifNoneMatch: '*' })).toBe(true);
    expect(await store.write(name, 'two', { ifNoneMatch: '*' })).toBe(false);
    const first = await store.read(name);
    expect(await store.write(name, 'two', { ifMatch: first?.etag as string })).toBe(true);
    expect(await store.write(name, 'three', { ifMatch: first?.etag as string })).toBe(false);
    expect((await store.read(name))?.text).toBe('two');
  });

  it('lets exactly one of many writers holding the same ETag win', async () => {
    const name = 'alert-recipients.json';
    await store.write(name, 'start');
    const etag = (await store.read(name))?.etag as string;
    const other = new LocalOpsStore(dir, 'ci-ops');
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        (i % 2 ? store : other).write(name, `writer ${i}`, { ifMatch: etag }),
      ),
    );
    expect(results.filter(Boolean)).toHaveLength(1);
    expect((await store.read(name))?.text).toBe(`writer ${results.indexOf(true)}`);
  });
});

describe('R2OpsStore', () => {
  interface Call {
    method: string;
    url: string;
    headers: Record<string, string>;
    body: string | undefined;
  }
  function r2(answer: () => Response): { store: R2OpsStore; calls: Call[] } {
    const calls: Call[] = [];
    const fetchFn: FetchFn = async (url, init) => {
      calls.push({
        method: init.method as string,
        url,
        headers: init.headers as Record<string, string>,
        body: init.body === undefined ? undefined : Buffer.from(init.body as Uint8Array).toString(),
      });
      return answer();
    };
    const store = new R2OpsStore({
      endpoint: ENDPOINT,
      bucket: 'tahub-ci-ops',
      credentials: { accessKeyId: 'OPSKEY', secretAccessKey: 'ops-secret' },
      fetch: fetchFn,
    });
    return { store, calls };
  }

  it('gets ops/<name> with its ETag, and null on 404', async () => {
    const found = r2(() => new Response('{}', { headers: { etag: '"abc"' } }));
    expect(await found.store.read('neon-usage.json')).toEqual({ text: '{}', etag: '"abc"' });
    expect(found.calls[0]?.url).toBe(`${ENDPOINT}/tahub-ci-ops/ops/neon-usage.json`);
    expect(found.calls[0]?.headers.authorization).toContain('Credential=OPSKEY/');
    expect(await r2(() => new Response('', { status: 404 })).store.read('neon-usage.json')).toBe(
      null,
    );
  });

  // If-Match compares strongly, so a weakened ETag (a compressed response) would never match.
  it('drops the weak mark of an ETag', async () => {
    const { store } = r2(() => new Response('{}', { headers: { etag: 'W/"abc"' } }));
    expect((await store.read('neon-usage.json'))?.etag).toBe('"abc"');
  });

  it('sends the condition as a signed header', async () => {
    const { store, calls } = r2(() => new Response(''));
    await store.write('alert-recipients.json', '{}', { ifMatch: '"abc"' });
    await store.write('alert-recipients.json', '{}', { ifNoneMatch: '*' });
    await store.write('alert-state.json', '{}');
    expect(calls.map((c) => [c.method, c.body])).toEqual([
      ['PUT', '{}'],
      ['PUT', '{}'],
      ['PUT', '{}'],
    ]);
    expect(calls[0]?.headers['if-match']).toBe('"abc"');
    expect(calls[0]?.headers.authorization).toContain('if-match');
    expect(calls[1]?.headers['if-none-match']).toBe('*');
    expect(calls[2]?.headers).not.toHaveProperty('if-match');
    expect(calls[2]?.headers).not.toHaveProperty('if-none-match');
  });

  it('turns 412 into false and any other failure into an error without the body', async () => {
    const refused = r2(
      () => new Response('<Error><Code>PreconditionFailed</Code></Error>', { status: 412 }),
    );
    expect(await refused.store.write('alert-state.json', '{}', { ifMatch: '"x"' })).toBe(false);
    const denied = r2(
      () => new Response('<Error><Code>AccessDenied</Code></Error>', { status: 403 }),
    );
    await expect(denied.store.write('alert-state.json', '{}')).rejects.toThrow(/403 AccessDenied/);
    await expect(denied.store.read('alert-state.json')).rejects.toThrow(/403 AccessDenied/);
  });
});
