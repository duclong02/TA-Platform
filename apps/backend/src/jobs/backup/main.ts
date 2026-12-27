// Cloud Run job `tahub-backup` (T-053): `node dist/jobs/backup/main.js`, started by the Scheduler
// job backup-daily at 02:00 Asia/Ho_Chi_Minh. Exit 0 = the night is recorded (dump, copy or skip).
import { connect, createJobContext, runJobMain } from '../job-context.js';
import { runBackup } from './run-backup.js';

runJobMain('backup', async () => {
  const ctx = createJobContext();
  let db;
  try {
    db = await connect(ctx.databaseUrl, 'tahub-backup');
  } catch (err) {
    // Suspended or unreachable database: nothing is touched, the log is the record.
    ctx.log.error('backup failed', {
      metric: 'backup_run',
      result: 'failed',
      reason: 'database_unavailable',
      err,
    });
    return 1;
  }
  try {
    return await runBackup(ctx, db);
  } finally {
    await db.end().catch(() => undefined);
  }
});
