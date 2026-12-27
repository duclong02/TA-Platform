// The two buckets the backup jobs may touch (T-053; ADR-0012 round 3 rights table):
//   tahub-<env>-backups  read and write, keys daily/YYYY-MM-DD.dump only
//   tahub-<env>-ops      read only, the two JSON files tahub-ops writes
// Each has its own R2 token. These keys are deliberately not part of ObjectStorage's rules
// (storage/object-storage.ts): the api and the worker have no way to name a backup.
// S3 API of R2: https://developers.cloudflare.com/r2/api/s3/api/
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readFile, readdir, rename, rm, stat, writeFile, copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { StorageError, StorageRuleError } from '../storage/object-storage.js';
import { xmlText, type FetchFn } from '../storage/r2-storage.js';
import {
  EMPTY_SHA256,
  sha256Hex,
  signRequest,
  uriEncode,
  type Credentials,
} from '../storage/sigv4.js';

export type OpsFile = 'neon-usage.json' | 'alert-recipients.json';

export interface DumpFile {
  /** The ICT calendar date in the file name. */
  date: string;
  bytes: number;
}

export interface ObjectDigest {
  bytes: number;
  sha256: string;
}

const DUMP_KEY = /^daily\/(\d{4}-\d{2}-\d{2})\.dump$/;

export function dumpKey(date: string): string {
  const key = `daily/${date}.dump`;
  if (!DUMP_KEY.test(key)) throw new StorageRuleError('dump date');
  return key;
}

const dumpsIn = (objects: readonly { key: string; bytes: number }[]): DumpFile[] =>
  objects
    .flatMap(({ key, bytes }) => {
      const date = DUMP_KEY.exec(key)?.[1];
      return date === undefined ? [] : [{ date, bytes }];
    })
    .sort((a, b) => (a.date < b.date ? -1 : 1));

/** Counts and hashes what flows through. */
function meter(): { stream: Transform; digest: () => ObjectDigest } {
  const hash = createHash('sha256');
  let bytes = 0;
  const stream = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      hash.update(chunk);
      bytes += chunk.length;
      cb(null, chunk);
    },
  });
  return { stream, digest: () => ({ bytes, sha256: hash.digest('hex') }) };
}

async function digestOf(source: Readable, file?: string): Promise<ObjectDigest> {
  const m = meter();
  if (file === undefined) {
    m.stream.resume();
    await pipeline(source, m.stream);
  } else {
    await pipeline(source, m.stream, createWriteStream(file, { mode: 0o600 }));
  }
  return m.digest();
}

export abstract class BackupStore {
  /** Oldest first. */
  abstract listDumps(): Promise<DumpFile[]>;
  /** Reads the stored object back; null when there is none. */
  abstract digest(date: string): Promise<ObjectDigest | null>;
  abstract putDump(date: string, body: Buffer): Promise<void>;
  /** Server-side copy: no bytes leave storage. */
  abstract copyDump(from: string, to: string): Promise<void>;
  abstract deleteDump(date: string): Promise<void>;
  abstract downloadDump(date: string, file: string): Promise<ObjectDigest>;
  abstract readOps(name: OpsFile): Promise<string | null>;
}

/** local/ci stand-in, same layout as storage/local-storage.ts: `<dir>/<bucket>/<key>` + meta. */
export class LocalBackupStore extends BackupStore {
  constructor(
    private readonly dir: string,
    private readonly backupBucket: string,
    private readonly opsBucket: string,
  ) {
    super();
  }

  private file(date: string): string {
    return join(this.dir, this.backupBucket, ...dumpKey(date).split('/'));
  }

  private async writeMeta(file: string, size: number): Promise<void> {
    const meta = { contentType: 'application/octet-stream', size, lastModified: new Date() };
    await writeFile(`${file}.meta.json`, JSON.stringify(meta));
  }

  async listDumps(): Promise<DumpFile[]> {
    const daily = join(this.dir, this.backupBucket, 'daily');
    let names: string[];
    try {
      names = await readdir(daily);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw e;
    }
    return dumpsIn(
      await Promise.all(
        names
          .filter((n) => DUMP_KEY.test(`daily/${n}`))
          .map(async (n) => ({ key: `daily/${n}`, bytes: (await stat(join(daily, n))).size })),
      ),
    );
  }

  async digest(date: string): Promise<ObjectDigest | null> {
    try {
      await stat(this.file(date));
    } catch {
      return null;
    }
    return digestOf(createReadStream(this.file(date)));
  }

  private async write(date: string, fill: (tmp: string) => Promise<void>): Promise<void> {
    const file = this.file(date);
    await mkdir(join(this.dir, this.backupBucket, 'daily'), { recursive: true });
    const tmp = `${file}.${randomUUID()}.tmp`;
    await fill(tmp);
    await rename(tmp, file);
    await this.writeMeta(file, (await stat(file)).size);
  }

  putDump(date: string, body: Buffer): Promise<void> {
    return this.write(date, (tmp) => writeFile(tmp, body, { mode: 0o600 }));
  }

  copyDump(from: string, to: string): Promise<void> {
    return this.write(to, (tmp) => copyFile(this.file(from), tmp));
  }

  async deleteDump(date: string): Promise<void> {
    await rm(this.file(date), { force: true });
    await rm(`${this.file(date)}.meta.json`, { force: true });
  }

  downloadDump(date: string, file: string): Promise<ObjectDigest> {
    return digestOf(createReadStream(this.file(date)), file);
  }

  async readOps(name: OpsFile): Promise<string | null> {
    try {
      return await readFile(join(this.dir, this.opsBucket, 'ops', name), 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw e;
    }
  }
}

export interface R2BackupOptions {
  endpoint: string;
  backupBucket: string;
  opsBucket: string;
  /** Object Read & Write on the backups bucket only. */
  backup: Credentials;
  /** Object Read on the ops bucket only. */
  ops: Credentials;
  fetch?: FetchFn;
}

const REGION = { region: 'auto', service: 's3' };
/** A dump is tens of MiB; listing and small files are not. */
const TRANSFER_TIMEOUT_MS = 10 * 60_000;
const CALL_TIMEOUT_MS = 30_000;

export class R2BackupStore extends BackupStore {
  constructor(private readonly o: R2BackupOptions) {
    super();
  }

  private url(bucket: string, key: string): URL {
    return new URL(`${this.o.endpoint}/${uriEncode(bucket)}/${uriEncode(key, false)}`);
  }

  private async call(
    operation: string,
    method: string,
    url: URL,
    credentials: Credentials,
    opts: {
      headers?: Record<string, string>;
      body?: Buffer;
      ok?: number[];
      timeoutMs?: number;
    } = {},
  ): Promise<Response> {
    const headers = signRequest({
      ...REGION,
      method,
      url,
      credentials,
      now: new Date(), // request signing needs the real time, never a test clock
      headers: opts.headers,
      payloadHash: opts.body ? sha256Hex(opts.body) : EMPTY_SHA256,
    });
    delete headers.host;
    let res: Response;
    try {
      res = await (this.o.fetch ?? fetch)(url.toString(), {
        method,
        headers,
        body: opts.body ? new Uint8Array(opts.body) : undefined,
        signal: AbortSignal.timeout(opts.timeoutMs ?? CALL_TIMEOUT_MS),
      });
    } catch {
      throw new StorageError(operation, undefined, 'network');
    }
    if (!(opts.ok ?? [200]).includes(res.status)) {
      const text = await res.text().catch(() => '');
      throw new StorageError(operation, res.status, xmlText(text, 'Code'));
    }
    return res;
  }

  async listDumps(): Promise<DumpFile[]> {
    const objects: { key: string; bytes: number }[] = [];
    let token: string | undefined;
    do {
      const url = new URL(`${this.o.endpoint}/${uriEncode(this.o.backupBucket)}`);
      url.searchParams.set('list-type', '2');
      url.searchParams.set('prefix', 'daily/');
      if (token !== undefined) url.searchParams.set('continuation-token', token);
      const xml = await (await this.call('list', 'GET', url, this.o.backup)).text();
      for (const m of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
        const c = m[1] as string;
        objects.push({ key: xmlText(c, 'Key') ?? '', bytes: Number(xmlText(c, 'Size') ?? '0') });
      }
      token =
        xmlText(xml, 'IsTruncated') === 'true' ? xmlText(xml, 'NextContinuationToken') : undefined;
    } while (token !== undefined);
    return dumpsIn(objects);
  }

  private async read(date: string, file?: string): Promise<ObjectDigest | null> {
    const res = await this.call(
      'get',
      'GET',
      this.url(this.o.backupBucket, dumpKey(date)),
      this.o.backup,
      { ok: [200, 404], timeoutMs: TRANSFER_TIMEOUT_MS },
    );
    if (res.status === 404) {
      await res.body?.cancel();
      return null;
    }
    const source = res.body ? Readable.fromWeb(res.body) : Readable.from([]);
    return digestOf(source, file);
  }

  digest(date: string): Promise<ObjectDigest | null> {
    return this.read(date);
  }

  async downloadDump(date: string, file: string): Promise<ObjectDigest> {
    const got = await this.read(date, file);
    if (got === null) throw new StorageError('get', 404, 'NoSuchKey');
    return got;
  }

  async putDump(date: string, body: Buffer): Promise<void> {
    await this.call('put', 'PUT', this.url(this.o.backupBucket, dumpKey(date)), this.o.backup, {
      headers: { 'content-type': 'application/octet-stream' },
      body,
      timeoutMs: TRANSFER_TIMEOUT_MS,
    });
  }

  async copyDump(from: string, to: string): Promise<void> {
    const source = `/${uriEncode(this.o.backupBucket)}/${uriEncode(dumpKey(from), false)}`;
    const res = await this.call(
      'copy',
      'PUT',
      this.url(this.o.backupBucket, dumpKey(to)),
      this.o.backup,
      { headers: { 'x-amz-copy-source': source }, timeoutMs: TRANSFER_TIMEOUT_MS },
    );
    // S3 can answer a copy with 200 and an error document.
    // https://docs.aws.amazon.com/AmazonS3/latest/API/API_CopyObject.html
    const code = xmlText(await res.text(), 'Code');
    if (code !== undefined) throw new StorageError('copy', res.status, code);
  }

  async deleteDump(date: string): Promise<void> {
    await this.call(
      'delete',
      'DELETE',
      this.url(this.o.backupBucket, dumpKey(date)),
      this.o.backup,
      {
        ok: [200, 204, 404],
      },
    );
  }

  async readOps(name: OpsFile): Promise<string | null> {
    const res = await this.call(
      'get',
      'GET',
      this.url(this.o.opsBucket, `ops/${name}`),
      this.o.ops,
      { ok: [200, 404] },
    );
    if (res.status === 404) {
      await res.body?.cancel();
      return null;
    }
    return res.text();
  }
}
