// Public surface of the E2E harness (T-011) for specs written in later milestones.
export { test, expect, type FlowStepFn, type Synth } from './fixtures.ts';
export { checkRequestOrigin, type OriginViolation } from './origin.ts';
export {
  MailpitClient,
  MailpitError,
  linksIn,
  type MailMessage,
  type MailSummary,
} from './mailpit.ts';
export { TestClock, type ClockState } from './clock.ts';
