// Tag for the data a test creates: file bytes, phones, e-mails, users, codes. It changes on every
// retry (and --repeat-each), because the backend keeps what the failed attempt left behind: an
// upload of the same bytes answers 200 DUPLICATE_FILE instead of 202, an invited user keeps the
// language the attempt switched to, and a value-list code already exists.
import { test, type TestInfo } from '@playwright/test';
import { runId } from './env.ts';

/** The run id itself on the first attempt; a suffix for every retry or repeat. */
export function attemptTag(run: string, info: Pick<TestInfo, 'retry' | 'repeatEachIndex'>): string {
  if (info.retry === 0 && info.repeatEachIndex === 0) return run;
  return `${run}-r${info.retry}n${info.repeatEachIndex}`;
}

/** The tag of the running test attempt; the run id outside a test (harness tests, servers). */
export function attemptId(): string {
  let info: TestInfo;
  try {
    info = test.info();
  } catch {
    return runId();
  }
  return attemptTag(runId(), info);
}
