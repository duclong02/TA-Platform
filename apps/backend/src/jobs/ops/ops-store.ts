// The ops bucket `tahub-<env>-ops` as tahub-ops uses it (T-070; ADR-0012 round 3): three small JSON
// files, read and written. The recipient cache is written conditionally so that two runs that
// overlap cannot replace a newer database read with an older one.
// R2 evaluates If-Match and If-None-Match of PutObject atomically and answers 412:
// https://developers.cloudflare.com/r2/api/s3/api/
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { StorageError } from '../../storage/object-storage.js';
import { xmlText, type FetchFn } from '../../storage/r2-storage.js';
import {
  EMPTY_SHA256,
  sha256Hex,
  signRequest,
  uriEncode,
  type Credentials,
} from '../../storage/sigv4.js';

export type OpsName = 'neon-usage.json' | 'alert-recipients.json' | 'alert-state.json';

export interface StoredText {
  text: string;
  etag: string;
}

/** `ifMatch`: replace exactly the version read. `ifNoneMatch`: create only. */
export type WriteCondition = { ifMatch: string } | { ifNoneMatch: '*' };

export abstract class OpsStore {
  abstract read(name: OpsName): Promise<StoredText | null>;
  /** False = the condition did not hold and nothing was written. */
  abstract write(name: OpsName, text: string, condition?: WriteCondition): Promise<boolean>;
}

/** A lock older than this was left behind by a killed process. */
const STALE_LOCK_MS = 10_000;

/** local/ci stand-in, same layout as storage/local-storage.ts: `<dir>/<bucket>/<key>` + meta. */
export class LocalOpsStore extends OpsStore {
  constructor(
    private readonly dir: string,
    private readonly bucket: string,
  ) {
    super();
  }

  private file(name: OpsName): string {
    return join(this.dir, this.bucket, 'ops', name);
  }

  async read(name: OpsName): Promise<StoredText | null> {
    let text: string;
    try {
      text = await readFile(this.file(name), 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw e;
    }
    return { text, etag: `"${createHash('md5').update(text).digest('hex')}"` };
  }

  /** Check and replace under a lock file: the two job definitions are separate processes. */
  private async locked<T>(file: string, work: () => Promise<T>): Promise<T> {
    const lock = `${file}.lock`;
    for (;;) {
      try {
        await (await open(lock, 'wx')).close();
        break;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
        const held = await stat(lock).catch(() => undefined);
        if (held && Date.now() - held.mtimeMs > STALE_LOCK_MS) await rm(lock, { force: true });
        else await sleep(5);
      }
    }
    try {
      return await work();
    } finally {
      await rm(lock, { force: true });
    }
  }

  async write(name: OpsName, text: string, condition?: WriteCondition): Promise<boolean> {
    const file = this.file(name);
    await mkdir(join(this.dir, this.bucket, 'ops'), { recursive: true });
    return this.locked(file, async () => {
      if (condition) {
        const current = await this.read(name);
        const holds =
          'ifMatch' in condition ? current?.etag === condition.ifMatch : current === null;
        if (!holds) return false;
      }
      const tmp = `${file}.${randomUUID()}.tmp`;
      await writeFile(tmp, text, { mode: 0o600 });
      await rename(tmp, file);
      const meta = {
        contentType: 'application/json',
        size: Buffer.byteLength(text),
        lastModified: new Date(),
      };
      await writeFile(`${file}.meta.json`, JSON.stringify(meta));
      return true;
    });
  }
}

export interface R2OpsOptions {
  endpoint: string;
  bucket: string;
  /** Object Read & Write on the ops bucket only. */
  credentials: Credentials;
  fetch?: FetchFn;
}

const TIMEOUT_MS = 30_000;

export class R2OpsStore extends OpsStore {
  constructor(private readonly o: R2OpsOptions) {
    super();
  }

  private async call(
    operation: 'get' | 'put',
    name: OpsName,
    ok: number[],
    headers: Record<string, string> = {},
    body?: Buffer,
  ): Promise<Response> {
    const url = new URL(
      `${this.o.endpoint}/${uriEncode(this.o.bucket)}/${uriEncode(`ops/${name}`, false)}`,
    );
    const method = operation.toUpperCase();
    const signed = signRequest({
      region: 'auto',
      service: 's3',
      method,
      url,
      credentials: this.o.credentials,
      now: new Date(), // request signing needs the real time, never a test clock
      headers,
      payloadHash: body ? sha256Hex(body) : EMPTY_SHA256,
    });
    delete signed.host;
    let res: Response;
    try {
      res = await (this.o.fetch ?? fetch)(url.toString(), {
        method,
        headers: signed,
        body: body ? new Uint8Array(body) : undefined,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new StorageError(operation, undefined, 'network');
    }
    if (!ok.includes(res.status)) {
      const text = await res.text().catch(() => '');
      throw new StorageError(operation, res.status, xmlText(text, 'Code'));
    }
    return res;
  }

  async read(name: OpsName): Promise<StoredText | null> {
    const res = await this.call('get', name, [200, 404]);
    if (res.status === 404) {
      await res.body?.cancel();
      return null;
    }
    const etag = (res.headers.get('etag') ?? '').replace(/^W\//, '');
    return { text: await res.text(), etag };
  }

  async write(name: OpsName, text: string, condition?: WriteCondition): Promise<boolean> {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (condition && 'ifMatch' in condition) headers['if-match'] = condition.ifMatch;
    else if (condition) headers['if-none-match'] = condition.ifNoneMatch;
    // 409: two conditional writes at the same moment; the caller reads again and retries.
    const res = await this.call(
      'put',
      name,
      condition ? [200, 409, 412] : [200],
      headers,
      Buffer.from(text, 'utf8'),
    );
    await res.body?.cancel();
    return res.status === 200;
  }
}
