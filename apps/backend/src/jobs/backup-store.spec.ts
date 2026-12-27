// T-053: the R2 request shapes of the backup jobs, against a recording fetch (the real bucket is
// only reachable on staging). Each bucket is reached with its own token and only its own keys exist.
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FetchFn } from '../storage/r2-storage.js';
import { LocalBackupStore, R2BackupStore, dumpKey } from './backup-store.js';

const ENDPOINT = `https://${'0'.repeat(32)}.r2.cloudflarestorage.com`;

interface Call {
  method: string;
  url: string;
  headers: Record<string, string>;
}

function store(answer: (call: Call) => Response): { r2: R2BackupStore; calls: Call[] } {
  const calls: Call[] = [];
  const fetchFn: FetchFn = async (url, init) => {
    const call = {
      method: init.method as string,
      url,
      headers: init.headers as Record<string, string>,
    };
    calls.push(call);
    return answer(call);
  };
  const r2 = new R2BackupStore({
    endpoint: ENDPOINT,
    backupBucket: 'tahub-ci-backups',
    opsBucket: 'tahub-ci-ops',
    backup: { accessKeyId: 'BACKUPKEY', secretAccessKey: 'backup-secret' },
    ops: { accessKeyId: 'OPSKEY', secretAccessKey: 'ops-secret' },
    fetch: fetchFn,
  });
  return { r2, calls };
}

const sha = (s: string): string => createHash('sha256').update(s).digest('hex');
const listing = `<ListBucketResult><IsTruncated>false</IsTruncated>
  <Contents><Key>daily/2026-12-02.dump</Key><Size>20</Size></Contents>
  <Contents><Key>daily/2026-12-01.dump</Key><Size>10</Size></Contents>
  <Contents><Key>daily/notes.txt</Key><Size>1</Size></Contents></ListBucketResult>`;

describe('R2BackupStore (T-053)', () => {
  it('names dumps by date only', () => {
    expect(dumpKey('2026-12-01')).toBe('daily/2026-12-01.dump');
    for (const bad of ['../x', '2026-12-01/..', '', '2026-1-1'])
      expect(() => dumpKey(bad)).toThrow();
  });

  it('lists daily/ oldest first and ignores anything that is not a dump', async () => {
    const { r2, calls } = store(() => new Response(listing));
    expect(await r2.listDumps()).toEqual([
      { date: '2026-12-01', bytes: 10 },
      { date: '2026-12-02', bytes: 20 },
    ]);
    expect(calls[0]?.url).toBe(`${ENDPOINT}/tahub-ci-backups?list-type=2&prefix=daily%2F`);
    expect(calls[0]?.headers.authorization).toContain('Credential=BACKUPKEY/');
  });

  it('puts with the body hash, reads back size and hash, copies and deletes', async () => {
    const { r2, calls } = store((c) =>
      c.method === 'GET' ? new Response('dump-bytes') : new Response('<CopyObjectResult/>'),
    );
    await r2.putDump('2026-12-01', Buffer.from('dump-bytes'));
    expect(await r2.digest('2026-12-01')).toEqual({ bytes: 10, sha256: sha('dump-bytes') });
    await r2.copyDump('2026-12-01', '2026-12-02');
    await r2.deleteDump('2026-12-01');
    expect(calls.map((c) => [c.method, c.url.replace(ENDPOINT, '')])).toEqual([
      ['PUT', '/tahub-ci-backups/daily/2026-12-01.dump'],
      ['GET', '/tahub-ci-backups/daily/2026-12-01.dump'],
      ['PUT', '/tahub-ci-backups/daily/2026-12-02.dump'],
      ['DELETE', '/tahub-ci-backups/daily/2026-12-01.dump'],
    ]);
    expect(calls[0]?.headers['x-amz-content-sha256']).toBe(sha('dump-bytes'));
    expect(calls[2]?.headers['x-amz-copy-source']).toBe('/tahub-ci-backups/daily/2026-12-01.dump');
  });

  it('treats an error document inside a 200 copy answer as a failure', async () => {
    const { r2 } = store(() => new Response('<Error><Code>InternalError</Code></Error>'));
    await expect(r2.copyDump('2026-12-01', '2026-12-02')).rejects.toThrow(/InternalError/);
  });

  it('reads the ops bucket with the read-only token; a missing file is null', async () => {
    const { r2, calls } = store((c) =>
      c.url.endsWith('neon-usage.json')
        ? new Response('{"a":1}')
        : new Response('<Error><Code>NoSuchKey</Code></Error>', { status: 404 }),
    );
    expect(await r2.readOps('neon-usage.json')).toBe('{"a":1}');
    expect(await r2.readOps('alert-recipients.json')).toBeNull();
    expect(calls.map((c) => c.url.replace(ENDPOINT, ''))).toEqual([
      '/tahub-ci-ops/ops/neon-usage.json',
      '/tahub-ci-ops/ops/alert-recipients.json',
    ]);
    for (const c of calls) expect(c.headers.authorization).toContain('Credential=OPSKEY/');
  });

  it('never quotes a credential in an error', async () => {
    const { r2 } = store(
      () => new Response('<Error><Code>AccessDenied</Code></Error>', { status: 403 }),
    );
    await expect(r2.listDumps()).rejects.toThrow('storage list failed (403 AccessDenied)');
  });
});

describe('LocalBackupStore', () => {
  it('writes, copies, lists, downloads and deletes under <dir>/<bucket>/daily', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'backup-store-'));
    try {
      const local = new LocalBackupStore(dir, 'b', 'o');
      expect(await local.listDumps()).toEqual([]);
      expect(await local.digest('2026-12-01')).toBeNull();
      expect(await local.readOps('neon-usage.json')).toBeNull();
      await local.putDump('2026-12-01', Buffer.from('abc'));
      await local.copyDump('2026-12-01', '2026-12-02');
      expect(await local.listDumps()).toEqual([
        { date: '2026-12-01', bytes: 3 },
        { date: '2026-12-02', bytes: 3 },
      ]);
      const out = join(dir, 'out');
      expect(await local.downloadDump('2026-12-02', out)).toEqual({ bytes: 3, sha256: sha('abc') });
      expect(await readFile(out, 'utf8')).toBe('abc');
      await local.deleteDump('2026-12-01');
      expect((await local.listDumps()).map((d) => d.date)).toEqual(['2026-12-02']);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
