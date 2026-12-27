// Cloud Run job `tahub-restore-test` (T-053): `node dist/jobs/restore-test/main.js`, started by the
// Scheduler job restore-test-monthly on the 1st at 03:00 Asia/Ho_Chi_Minh. Exit 0 = the newest dump
// restored and matched.
import { createJobContext, runJobMain } from '../job-context.js';
import { runRestoreTest } from './run-restore-test.js';

runJobMain('restore-test', () => runRestoreTest(createJobContext()));
