'use client';
// T-046 / FE-021 AC1, INT-007.1: the review queue (PARSED drafts). T-047 / FE-022 AC1, INT-008.1:
// the failed list (FAILED items with their reasons in the user's language). Both newest first
// (the backend's order, Q-015), one `listParseItems` call per opening (pressing the menu item of
// the open list counts as an opening); the page never reloads the list by itself.
import { useState } from 'react';
import { useFormatter, useLocale, useTranslations } from '@/i18n';
import { apiClient } from '@/shell/api/client';
import { useApiQuery, type Sleep } from '@/shell/api/useApiQuery';
import { AppLink } from '@/shell/AppLink';
import { useNavReselect } from '@/shell/nav-reselect';
import { TableScroll } from '@/shell/TableScroll';
import {
  FAILED_ITEM_PATH,
  FAILED_PATH,
  REVIEW_ITEM_PATH,
  REVIEW_PATH,
  buildHref,
} from '@/shell/routes';
import { QueryStateView } from '@/states';
import { PARSE_LIST_PAGE_SIZE, type ParseItemSummary } from './model';

type Kind = 'review' | 'failed';

function UploadedAt({ at }: { at: string }) {
  const format = useFormatter();
  return (
    <time dateTime={at}>
      {format.dateTime(new Date(at), { dateStyle: 'short', timeStyle: 'short' })}
    </time>
  );
}

/** FE-022 AC1: the reasons in the UI language; follows a language switch without a new call. */
export function FailedReasons({ reasons }: { reasons: ParseItemSummary['reasons'] }) {
  const locale = useLocale();
  return (
    <ul className="failed-reasons" data-testid="failed-reasons">
      {(reasons ?? []).map((r) => (
        <li key={r.code} data-code={r.code}>
          {locale === 'en' ? r.message_en : r.message_vi}
        </li>
      ))}
    </ul>
  );
}

function Rows({ kind, items }: { kind: Kind; items: ParseItemSummary[] }) {
  const t = useTranslations('parseItems');
  const path = kind === 'review' ? REVIEW_ITEM_PATH : FAILED_ITEM_PATH;
  return (
    <tbody>
      {items.map((item) => (
        <tr key={item.id} data-testid={`${kind}-row`} data-item-id={item.id}>
          <td data-testid={`${kind}-name`}>
            <AppLink href={buildHref(path, { id: item.id })}>
              {item.draftFullName?.trim() || t('noName')}
            </AppLink>
          </td>
          {kind === 'failed' && (
            <td>
              <FailedReasons reasons={item.reasons} />
            </td>
          )}
          <td data-testid={`${kind}-uploaded-at`}>
            <UploadedAt at={item.createdAt} />
          </td>
          <td data-testid={`${kind}-uploaded-by`}>{item.uploadedBy.displayName}</td>
          {kind === 'review' && (
            <td>
              {item.hasPossibleDuplicates && (
                <span className="badge badge-warn" data-testid="review-duplicates">
                  {t('possibleDuplicates')}
                </span>
              )}
            </td>
          )}
        </tr>
      ))}
    </tbody>
  );
}

function ParseItemTable({ kind, items }: { kind: Kind; items: ParseItemSummary[] }) {
  const t = useTranslations('parseItems');
  return (
    <>
      <TableScroll label={kind === 'review' ? t('reviewTable') : t('failedTable')}>
        <table className="data-table" data-testid={`${kind}-table`}>
          <thead>
            <tr>
              <th scope="col">{t('name')}</th>
              {kind === 'failed' && <th scope="col">{t('reasons')}</th>}
              <th scope="col">{t('uploadedAt')}</th>
              <th scope="col">{t('uploadedBy')}</th>
              {kind === 'review' && <th scope="col">{t('duplicates')}</th>}
            </tr>
          </thead>
          <Rows kind={kind} items={items} />
        </table>
      </TableScroll>
      {items.length === 0 && (
        <p className="state state-empty" data-testid={`${kind}-empty`}>
          {kind === 'review' ? t('reviewEmpty') : t('failedEmpty')}
        </p>
      )}
    </>
  );
}

function ListPage({
  kind,
  page,
  onPage,
  sleep,
}: {
  kind: Kind;
  page: number;
  onPage: (page: number) => void;
  sleep?: Sleep;
}) {
  const t = useTranslations('parseItems');
  const { state, retry } = useApiQuery(
    () =>
      apiClient().GET('/parse-items', {
        params: {
          query: {
            status: kind === 'review' ? 'PARSED' : 'FAILED',
            page,
            pageSize: PARSE_LIST_PAGE_SIZE,
          },
        },
      }),
    { sleep },
  );
  return (
    <QueryStateView state={state} onRetry={retry}>
      {(data) => {
        const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
        return (
          <>
            <p className="result-count">{t('total', { total: data.total })}</p>
            <ParseItemTable kind={kind} items={data.items} />
            {pages > 1 && (
              <nav aria-label={t('pagination')} className="pager">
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

function ParseItemList({ kind, sleep }: { kind: Kind; sleep?: Sleep }) {
  const t = useTranslations('parseItems');
  const [page, setPage] = useState(1);
  const [opened, setOpened] = useState(0);
  // The menu item of this list pressed again: a fresh first page (one new list call).
  useNavReselect(kind === 'review' ? REVIEW_PATH : FAILED_PATH, () => {
    setPage(1);
    setOpened((n) => n + 1);
  });
  return (
    <section aria-labelledby={`${kind}-title`} className="parse-list">
      <h1 id={`${kind}-title`}>{kind === 'review' ? t('reviewTitle') : t('failedTitle')}</h1>
      <p className="hint">{kind === 'review' ? t('reviewIntro') : t('failedIntro')}</p>
      <ListPage key={`${page}-${opened}`} kind={kind} page={page} onPage={setPage} sleep={sleep} />
    </section>
  );
}

export function ReviewQueueView({ sleep }: { sleep?: Sleep } = {}) {
  return <ParseItemList kind="review" sleep={sleep} />;
}

export function FailedListView({ sleep }: { sleep?: Sleep } = {}) {
  return <ParseItemList kind="failed" sleep={sleep} />;
}
