// The log-based metrics of T-054 as the tests see them: the same definitions file that
// infra/gcp/95-observability.sh turns into Cloud Logging filters, matched against real log lines.
// A renamed message or field then fails a test instead of leaving a metric silently empty.
import { readFileSync } from 'node:fs';
import { JsonLogger } from '../common/logging/json-logger.js';

export interface LogMetric {
  name: string;
  runtimes: ('service' | 'job')[];
  msg: string[];
  where?: ({ field: string; in: string[] } | { field: string; gt: number })[];
  labels?: Record<string, string>;
  value?: string;
}

export type LogLine = Record<string, unknown>;

export function logMetrics(): LogMetric[] {
  return JSON.parse(
    readFileSync(new URL('../../../../infra/gcp/monitoring/metrics.json', import.meta.url), 'utf8'),
  ) as LogMetric[];
}

export function logMetric(name: string): LogMetric {
  const found = logMetrics().find((m) => m.name === name);
  if (!found) throw new Error(`no log-based metric ${name}`);
  return found;
}

/** A logger at the production level that keeps what it would have written to stdout. */
export function capturingLogger(): { logger: JsonLogger; lines: LogLine[] } {
  const lines: LogLine[] = [];
  return { logger: new JsonLogger('info', (l) => lines.push(JSON.parse(l) as LogLine)), lines };
}

function counts(metric: LogMetric, line: LogLine): boolean {
  if (!metric.msg.includes(line['msg'] as string)) return false;
  return (metric.where ?? []).every((w) =>
    'in' in w ? w.in.includes(String(line[w.field])) : Number(line[w.field]) > w.gt,
  );
}

/** The lines the metric would count. Fails when one of them lacks a label or the value. */
export function counted(name: string, lines: readonly LogLine[]): LogLine[] {
  const metric = logMetric(name);
  const found = lines.filter((l) => counts(metric, l));
  for (const line of found) {
    for (const field of Object.values(metric.labels ?? {})) {
      // `reason` is only set on a failure; Cloud Logging then records an empty label.
      if (field !== 'reason' && typeof line[field] !== 'string' && typeof line[field] !== 'number')
        throw new Error(`${name}: a ${String(line['msg'])} line has no ${field}`);
    }
    if (metric.value !== undefined && typeof line[metric.value] !== 'number')
      throw new Error(`${name}: a ${String(line['msg'])} line has no number ${metric.value}`);
  }
  return found;
}
