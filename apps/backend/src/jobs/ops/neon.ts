// Neon's figures for the current consumption period (ADR-0012 round 2 "metric source"):
// GET /projects/{project_id} -> project.data_transfer_bytes, compute_time_seconds,
// consumption_period_start, consumption_period_end.
// https://neon.com/docs/reference/api/projects/get-project (the numbers are "not intended for
// billing or metering"; spike T-068 compares them with the console).
// The key is project-scoped and lives in the ops secret only.
import { getJson, SourceError } from './source-error.js';

export interface NeonReading {
  dataTransferBytes: number;
  computeTimeSeconds: number;
  periodStart: string;
  periodEnd: string;
}

export async function readNeonUsage(o: {
  fetch: typeof fetch;
  baseUrl: string;
  projectId: string;
  apiKey: string | undefined;
}): Promise<NeonReading> {
  if (o.apiKey === undefined) throw new SourceError('no_key');
  const body = (await getJson(o.fetch, `${o.baseUrl}/projects/${o.projectId}`, {
    headers: { Authorization: `Bearer ${o.apiKey}`, Accept: 'application/json' },
  })) as { project?: Record<string, unknown> } | null;
  const p = body?.project;
  const count = (v: unknown): number => {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) throw new SourceError('unusable');
    return v;
  };
  const instant = (v: unknown): string => {
    if (typeof v !== 'string' || Number.isNaN(Date.parse(v))) throw new SourceError('unusable');
    return v;
  };
  return {
    dataTransferBytes: count(p?.data_transfer_bytes),
    computeTimeSeconds: count(p?.compute_time_seconds),
    periodStart: instant(p?.consumption_period_start),
    periodEnd: instant(p?.consumption_period_end),
  };
}
