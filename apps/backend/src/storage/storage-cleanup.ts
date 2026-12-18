// Storage clean-up with the outbox (ADR-0010, BE-014, T-041): delete objects now; a key whose
// delete fails goes to storage_delete_outbox, which the daily maintenance retries. Used for a CV
// file's objects (the original and its PDF rendition, decision #28) and for orphans the parse job
// leaves when its result is dropped. Keys only, never file names or content.
import type { Database } from '../database/database.module.js';
import { assertKey, type ObjectStorage } from './object-storage.js';

/** Every object a CV file owns: the original and, when there is one, its PDF rendition. */
export function cvFileObjectKeys(f: { storageKey: string; renditionKey: string | null }): string[] {
  return f.renditionKey === null ? [f.storageKey] : [f.storageKey, f.renditionKey];
}

/** Deletes each key; a failed delete is queued in the outbox. Returns how many were queued. */
export async function deleteOrQueue(
  db: Pick<Database, '$executeRaw'>,
  storage: ObjectStorage,
  keys: readonly string[],
): Promise<number> {
  let queued = 0;
  for (const key of keys) {
    assertKey(key);
    try {
      await storage.delete(key);
    } catch {
      await db.$executeRaw`
        INSERT INTO storage_delete_outbox (storage_key) VALUES (${key})
        ON CONFLICT (storage_key) DO NOTHING`;
      queued += 1;
    }
  }
  return queued;
}
