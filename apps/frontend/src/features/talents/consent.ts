import type { components } from '@tahub/contracts';

export type ConsentSource = components['schemas']['ConsentSource'];

/** BE-010 consent sources in the order offered; "Job portal" is the default (Q-036). */
export const CONSENT_SOURCES: readonly ConsentSource[] = ['job_portal', 'email', 'form', 'other'];
