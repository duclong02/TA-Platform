// TC-102 / R-006: projection of the Neon Free limits from a measured database and dump. Pure.
// The only figure that is not measured is the application traffic, which uses the ADR-0012
// assumption (about 5,000 requests a day of about 5 KB); CU-hours are given as the number of
// active hours a day that reach the limit, because no usage has been measured.

export interface ProjectionInput {
  /** Uncompressed size of one dump: what crosses Neon's network. */
  dumpRawBytes: number;
  egressLimitBytes: number;
  cuHoursLimit: number;
  computeUnits: number;
}

export const ADR_APP_REQUESTS_PER_DAY = 5_000;
export const ADR_APP_BYTES_PER_REQUEST = 5_000;
/** Alert level of Q-047: a projection at or above it is a finding. */
export const ALERT_SHARE = 0.7;

export interface Projection {
  /** TC-102: dump bytes x 30. */
  dumps30: number;
  /** ADR-0012: about 22 days a month have writes; unchanged days copy the old dump. */
  dumps22: number;
  appBytes: number;
  share30: number;
  share22: number;
  /** Active hours a day, over 30 days, at which CU-hours reach 70% and 100%. */
  hoursPerDayAtAlert: number;
  hoursPerDayAtLimit: number;
}

export function project(i: ProjectionInput): Projection {
  const appBytes = ADR_APP_REQUESTS_PER_DAY * ADR_APP_BYTES_PER_REQUEST * 30;
  const dumps30 = i.dumpRawBytes * 30;
  const dumps22 = i.dumpRawBytes * 22;
  const hours = (share: number): number => (i.cuHoursLimit * share) / i.computeUnits / 30;
  return {
    dumps30,
    dumps22,
    appBytes,
    share30: (dumps30 + appBytes) / i.egressLimitBytes,
    share22: (dumps22 + appBytes) / i.egressLimitBytes,
    hoursPerDayAtAlert: hours(ALERT_SHARE),
    hoursPerDayAtLimit: hours(1),
  };
}
