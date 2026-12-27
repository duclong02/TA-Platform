'use client';
// T-052 / FE-040 AC2, BE-044 AC1, INT-011.2: database and file-storage size against the free
// limits, and the last backup, from `getUsage` (Admin only). The warning is the API's own flag
// (ratio >= 0.8). A failed call shows an error, never a size of zero.
import type { components } from '@tahub/contracts';
import { useFormatter, useTranslations } from '@/i18n';
import { AdminOnly } from '@/features/admin/AdminOnly';
import { apiClient } from '@/shell/api/client';
import { isForbidden } from '@/shell/api/failure';
import { useApiQuery, type Sleep } from '@/shell/api/useApiQuery';
import { ErrorState, QueryStateView } from '@/states';
import { formatBytes, shownRatio } from './format';

type Usage = components['schemas']['Usage'];
type UsageMeter = components['schemas']['UsageMeter'];

export function UsageView({ sleep }: { sleep?: Sleep } = {}) {
  const t = useTranslations('usage');
  return (
    <section aria-labelledby="usage-title" className="usage">
      <h1 id="usage-title">{t('title')}</h1>
      <AdminOnly>
        <p className="hint">{t('intro')}</p>
        <UsageLoader sleep={sleep} />
      </AdminOnly>
    </section>
  );
}

function UsageLoader({ sleep }: { sleep?: Sleep }) {
  const { state, retry } = useApiQuery(() => apiClient().GET('/admin/usage'), { sleep });
  if (state.status === 'error' && !isForbidden(state.failure)) {
    return <ErrorState failure={state.failure} onRetry={retry} testId="usage-error" />;
  }
  return (
    <QueryStateView state={state} onRetry={retry}>
      {(usage) => <UsagePanel usage={usage} />}
    </QueryStateView>
  );
}

function UsagePanel({ usage }: { usage: Usage }) {
  const t = useTranslations('usage');
  const format = useFormatter();
  const lastBackupAt = usage.lastBackupAt ?? null;
  return (
    <div className="usage-panel" data-testid="usage-panel">
      <Meter name="database" label={t('database')} meter={usage.database} />
      <Meter name="storage" label={t('storage')} meter={usage.storage} note={t('storageNote')} />
      <p data-testid="usage-last-backup" data-at={lastBackupAt ?? ''}>
        {lastBackupAt ? (
          <>
            {t('lastBackup')}{' '}
            <time dateTime={lastBackupAt}>
              {format.dateTime(new Date(lastBackupAt), {
                dateStyle: 'medium',
                timeStyle: 'short',
              })}
            </time>
          </>
        ) : (
          t('noBackup')
        )}
      </p>
    </div>
  );
}

function Meter({
  name,
  label,
  meter,
  note,
}: {
  name: 'database' | 'storage';
  label: string;
  meter: UsageMeter;
  note?: string;
}) {
  const t = useTranslations('usage');
  const format = useFormatter();
  const number = (n: number) => format.number(n, { maximumFractionDigits: 1 });
  const titleId = `usage-${name}-title`;
  return (
    <section
      className={meter.warning ? 'usage-meter usage-meter-warning' : 'usage-meter'}
      aria-labelledby={titleId}
      data-testid={`usage-${name}`}
      data-used-bytes={meter.usedBytes}
      data-limit-bytes={meter.limitBytes}
      data-warning={meter.warning}
    >
      <h2 id={titleId}>{label}</h2>
      <p>
        {t('ofLimit', {
          used: formatBytes(meter.usedBytes, number),
          limit: formatBytes(meter.limitBytes, number),
          percent: format.number(shownRatio(meter.ratio), {
            style: 'percent',
            maximumFractionDigits: 1,
          }),
        })}
      </p>
      <progress max={1} value={Math.min(meter.ratio, 1)} aria-labelledby={titleId} />
      {meter.warning && (
        <p className="usage-warning" data-testid="usage-warning">
          {t('warning')}
        </p>
      )}
      {note && <p className="hint">{note}</p>}
    </section>
  );
}
