// Public surface of the E2E harness (T-011, T-013) for specs written in later milestones.
export { test, expect, createMailReader, type FlowStepFn, type Synth } from './fixtures.ts';
export { checkRequestOrigin, type OriginViolation } from './origin.ts';
export {
  CaptureDirMailReader,
  MailError,
  linksIn,
  type MailMessage,
  type MailReader,
  type MailSummary,
} from './mail.ts';
export { MailpitClient, MailpitError } from './mailpit.ts';
export { TestClock, type ClockState } from './clock.ts';
export * as api from './api.ts';
export { ui, PATHS } from './ui.ts';
export { BOOTSTRAP_ADMIN, uniqueUser } from './users.ts';
export { withLock } from './lock.ts';
