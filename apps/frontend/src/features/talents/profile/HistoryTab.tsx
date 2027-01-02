'use client';
// FE-011 AC3 / INT-004.4: the History tab lists changes (who, when, field, old → new), newest
// first. `listTalentHistory` is called each time the tab is opened (TC-133: once per opening).
import { useState } from 'react';
import { useFormatter, useTranslations } from '@/i18n';
import { apiClient } from '@/shell/api/client';
import { useApiQuery, type Sleep } from '@/shell/api/useApiQuery';
import { TableScroll } from '@/shell/TableScroll';
import { Empty, QueryStateView } from '@/states';

export const HISTORY_PAGE_SIZE = 25;

/** A history value as text: strings as they are, other JSON compactly, nothing as "—". */
export function historyValue(v: unknown): string {
  if (v === undefined || v === null || v === '') return '—';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return JSON.stringify(v);
}

export function HistoryTab({ talentId, sleep }: { talentId: string; sleep?: Sleep }) {
  const [page, setPage] = useState(1);
  return <HistoryPage key={page} talentId={talentId} page={page} onPage={setPage} sleep={sleep} />;
}

function HistoryPage({
  talentId,
  page,
  onPage,
  sleep,
}: {
  talentId: string;
  page: number;
  onPage: (p: number) => void;
  sleep?: Sleep;
}) {
  const t = useTranslations('talentProfile');
  const format = useFormatter();
  const { state, retry } = useApiQuery(
    () =>
      apiClient().GET('/talents/{talentId}/history', {
        params: { path: { talentId }, query: { page, pageSize: HISTORY_PAGE_SIZE } },
      }),
    { sleep },
  );
  return (
    <QueryStateView state={state} onRetry={retry}>
      {(data) => {
        if (data.items.length === 0) return <Empty message={t('noHistory')} />;
        const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
        return (
          <>
            <TableScroll label={t('history')}>
              <table className="data-table" data-testid="history-table">
                <caption className="visually-hidden">{t('history')}</caption>
                <thead>
                  <tr>
                    <th scope="col">{t('historyWhen')}</th>
                    <th scope="col">{t('historyWho')}</th>
                    <th scope="col">{t('historyAction')}</th>
                    <th scope="col">{t('historyField')}</th>
                    <th scope="col">{t('historyChange')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((h) => (
                    <tr key={h.id} data-testid="history-entry">
                      <td>
                        <time dateTime={h.at}>
                          {format.dateTime(new Date(h.at), {
                            dateStyle: 'short',
                            timeStyle: 'short',
                          })}
                        </time>
                      </td>
                      <td data-testid="history-actor">{h.actor.displayName}</td>
                      <td data-testid="history-action" data-action={h.action}>
                        {t(`historyActions.${h.action}`)}
                      </td>
                      <td data-testid="history-field">{h.field ?? '—'}</td>
                      <td className="cell-wrap" data-testid="history-change">
                        <span className="history-old">{historyValue(h.oldValue)}</span>
                        {' → '}
                        <span className="history-new">{historyValue(h.newValue)}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableScroll>
            {pages > 1 && (
              <nav aria-label={t('historyPages')} className="pager">
                <button type="button" disabled={page <= 1} onClick={() => onPage(page - 1)}>
                  {t('previous')}
                </button>
                <span>{t('pageOf', { page, pages })}</span>
                <button type="button" disabled={page >= pages} onClick={() => onPage(page + 1)}>
                  {t('next')}
                </button>
              </nav>
            )}
          </>
        );
      }}
    </QueryStateView>
  );
}
