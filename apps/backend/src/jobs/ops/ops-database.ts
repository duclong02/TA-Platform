// The only two things `tahub_ops_ro` may read (migration 0010): users and usage_counters.
import { activeAdminEmails } from '../admins.js';
import { connect } from '../job-context.js';
import type { OpsDatabase } from './run-ops.js';

export async function openOpsDatabase(databaseUrl: string): Promise<OpsDatabase> {
  const client = await connect(databaseUrl, 'tahub-ops');
  return {
    activeAdmins: () => activeAdminEmails(client),
    latestSizes: async () => {
      const r = await client.query<{ db_bytes: number; storage_bytes: number }>(
        `SELECT db_bytes::float8 AS db_bytes, storage_bytes::float8 AS storage_bytes
           FROM usage_counters ORDER BY measured_at DESC LIMIT 1`,
      );
      const row = r.rows[0];
      return row && { dbBytes: row.db_bytes, storageBytes: row.storage_bytes };
    },
    end: () => client.end(),
  };
}
