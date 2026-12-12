'use client';
// INT-013.1: the health page shows the backend `status` and `version` (getHealth, no session).
import { useTranslations } from '@/i18n';
import { apiClient } from '@/shell/api/client';
import { useApiQuery, type Sleep } from '@/shell/api/useApiQuery';
import { QueryStateView } from '@/states';

const loadHealth = () => apiClient().GET('/health');

export function HealthView({ sleep }: { sleep?: Sleep } = {}) {
  const t = useTranslations('health');
  const { state, retry } = useApiQuery(loadHealth, { sleep });
  return (
    <section aria-labelledby="health-title">
      <h1 id="health-title">{t('title')}</h1>
      <QueryStateView state={state} onRetry={retry}>
        {(data) => (
          <dl className="facts">
            <dt>{t('status')}</dt>
            <dd data-testid="health-status">{data.status === 'ok' ? t('ok') : data.status}</dd>
            <dt>{t('version')}</dt>
            <dd data-testid="health-version">
              <code>{data.version}</code>
            </dd>
          </dl>
        )}
      </QueryStateView>
    </section>
  );
}
