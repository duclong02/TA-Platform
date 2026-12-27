// TC-140 overlap case (ADR-0012 review 3): `ops/alert-recipients.json` holds the Admin set of the
// newest database read, whatever order the two job runs write in.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalOpsStore, type OpsName, type StoredText, type WriteCondition } from './ops-store.js';
import { parseRecipientsFile, storeRecipients } from './recipients.js';

const OLD = { readAt: new Date('2026-12-10T02:00:00Z'), emails: ['a@example.test'] };
const NEW = { readAt: new Date('2026-12-10T02:00:05Z'), emails: ['b@example.test'] };
const NAME = 'alert-recipients.json';

/** Lets another writer in between this writer's read and its write. */
class Interleaved extends LocalOpsStore {
  between: (() => Promise<unknown>) | undefined;
  refused = 0;

  override async read(name: OpsName): Promise<StoredText | null> {
    const got = await super.read(name);
    const other = this.between;
    this.between = undefined;
    await other?.();
    return got;
  }

  override async write(name: OpsName, text: string, c?: WriteCondition): Promise<boolean> {
    const ok = await super.write(name, text, c);
    if (!ok) this.refused += 1;
    return ok;
  }
}

describe('alert recipient cache', () => {
  let dir: string;
  let store: Interleaved;
  let other: LocalOpsStore;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'tahub-recipients-'));
    store = new Interleaved(dir, 'ci-ops');
    other = new LocalOpsStore(dir, 'ci-ops');
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  const stored = async () => parseRecipientsFile((await other.read(NAME))?.text ?? null);

  it('holds readAt and the emails only', async () => {
    await storeRecipients(store, OLD);
    expect(JSON.parse((await other.read(NAME))?.text as string)).toEqual({
      readAt: '2026-12-10T02:00:00.000Z',
      emails: ['a@example.test'],
    });
  });

  it('TC-140 (i) the older read written last does not overwrite', async () => {
    await storeRecipients(other, NEW);
    expect(await storeRecipients(store, OLD)).toEqual(NEW);
    expect(await stored()).toEqual(NEW);
  });

  it.each([
    ['the newer one is refused (412), reads again and writes', NEW, OLD],
    ['the older one is refused (412), reads again and gives way', OLD, NEW],
  ])('TC-140 (ii) both read the same ETag: %s', async (_case, mine, theirs) => {
    await storeRecipients(other, { readAt: new Date('2026-12-09T00:00:00Z'), emails: [] });
    store.between = () => storeRecipients(other, theirs);
    expect(await storeRecipients(store, mine)).toEqual(NEW);
    expect(store.refused).toBe(1);
    expect(await stored()).toEqual(NEW);
  });

  it('TC-140 both find no file: the second create is refused and the newer read stays', async () => {
    store.between = () => storeRecipients(other, NEW);
    expect(await storeRecipients(store, OLD)).toEqual(NEW);
    expect(await stored()).toEqual(NEW);
  });

  it('replaces a file that cannot be read', async () => {
    await other.write(NAME, 'not json');
    await storeRecipients(store, OLD);
    expect(await stored()).toEqual(OLD);
  });
});
