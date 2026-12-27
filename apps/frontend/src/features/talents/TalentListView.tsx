'use client';
// T-027 / FE-010 AC1-AC2, INT-004.1, NFR-005: the talent list with one search box and a
// review-status filter. The search text is personal data (names, phones, emails): it stays in
// component state and in this module's memory only, and travels in the body of
// `POST /talents/search` (`listTalents`), never in a page URL or a query string (TC-126, G2-05).
// The memory keeps the last search for the Back button (TC-126) and is gone on reload or sign-out
// (a full-page move). Nothing is written to browser storage.
import { useCallback, useLayoutEffect, useState, type FormEvent } from 'react';
import type { components } from '@tahub/contracts';
import { useFormatter, useTerms, useTranslations } from '@/i18n';
import { apiClient } from '@/shell/api/client';
import { useApiQuery, type Sleep } from '@/shell/api/useApiQuery';
import { AppLink } from '@/shell/AppLink';
import { TALENT_NEW_PATH, TALENT_VIEW_PATH, buildHref } from '@/shell/routes';
import { TableScroll } from '@/shell/TableScroll';
import { Empty, QueryStateView } from '@/states';
import { useProvinces } from '@/features/pickers/catalogues';

type ReviewStatus = components['schemas']['ReviewStatus'];
type TalentSummary = components['schemas']['TalentSummary'];

export const TALENTS_PAGE_SIZE = 25;

export type TalentSearch = { q: string; reviewStatus: ReviewStatus | null; page: number };

const EMPTY_SEARCH: TalentSearch = { q: '', reviewStatus: null, page: 1 };

/** The last search of this page load (memory only). */
let lastSearch: TalentSearch = EMPTY_SEARCH;

/** Tests only: a fresh page load. */
export function resetTalentSearchMemory() {
  lastSearch = EMPTY_SEARCH;
}

/** The `listTalents` body: empty `q` and "all" are left out (an empty `q` lists everything). */
export function searchBody(s: TalentSearch) {
  const q = s.q.trim();
  return {
    ...(q ? { q } : {}),
    ...(s.reviewStatus ? { reviewStatus: s.reviewStatus } : {}),
    page: s.page,
    pageSize: TALENTS_PAGE_SIZE,
  };
}

export function TalentListView({ sleep }: { sleep?: Sleep } = {}) {
  const t = useTranslations('talentList');
  const terms = useTerms();
  const [search, setSearchState] = useState<TalentSearch>(lastSearch);
  const [draft, setDraft] = useState(lastSearch.q);
  // The number found, kept here: the live region must stay on the page while a new search loads.
  const [total, setTotal] = useState<number | null>(null);
  const reportTotal = useCallback((n: number | null) => setTotal(n), []);

  function setSearch(next: TalentSearch) {
    lastSearch = next;
    setSearchState(next);
  }

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSearch({ ...search, q: draft.trim(), page: 1 });
  }

  return (
    <section aria-labelledby="talents-title" className="talents">
      <div className="users-toolbar">
        <h1 id="talents-title">{t('title', terms)}</h1>
        <AppLink
          href={TALENT_NEW_PATH}
          className="button-link button-primary"
          data-testid="create-talent"
        >
          {t('create', terms)}
        </AppLink>
      </div>
      <form
        role="search"
        className="talent-search"
        data-testid="talent-search-form"
        onSubmit={submit}
      >
        <div className="talent-search-field">
          <label htmlFor="talent-search">{t('search', terms)}</label>
          <input
            id="talent-search"
            data-testid="talent-search"
            name="q"
            type="search"
            autoComplete="off"
            spellCheck={false}
            maxLength={200}
            aria-describedby="talent-search-hint"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          <span id="talent-search-hint" className="hint">
            {t('searchHint')}
          </span>
        </div>
        <div className="talent-search-field">
          <label htmlFor="talent-review-filter">{t('reviewFilter')}</label>
          <select
            id="talent-review-filter"
            data-testid="talent-review-filter"
            value={search.reviewStatus ?? ''}
            onChange={(e) =>
              setSearch({
                ...search,
                q: draft.trim(),
                reviewStatus: (e.target.value || null) as ReviewStatus | null,
                page: 1,
              })
            }
          >
            <option value="">{t('all')}</option>
            <option value="unchecked">{t('unchecked')}</option>
            <option value="checked">{t('checked')}</option>
          </select>
        </div>
        <button type="submit" className="button-primary" data-testid="talent-search-submit">
          {t('searchButton')}
        </button>
      </form>
      {/* With nothing found the empty state says it in words; the number is for screen readers. */}
      <p className={total === 0 ? 'visually-hidden' : 'result-count'} aria-live="polite">
        {total === null ? '' : t('total', { ...terms, total })}
      </p>
      <TalentResults
        key={JSON.stringify(search)}
        search={search}
        sleep={sleep}
        onPage={(page) => setSearch({ ...search, page })}
        onTotal={reportTotal}
      />
    </section>
  );
}

function TalentResults({
  search,
  onPage,
  onTotal,
  sleep,
}: {
  search: TalentSearch;
  onPage: (page: number) => void;
  onTotal: (total: number | null) => void;
  sleep?: Sleep;
}) {
  const t = useTranslations('talentList');
  const terms = useTerms();
  const { state, retry } = useApiQuery(
    () => apiClient().POST('/talents/search', { body: searchBody(search) }),
    { sleep },
  );
  const total = state.status === 'success' ? state.data.total : null;
  // Before the paint, so the number and the rows appear together.
  useLayoutEffect(() => onTotal(total), [onTotal, total]);
  const filtered = search.q.trim() !== '' || search.reviewStatus !== null;
  return (
    <QueryStateView state={state} onRetry={retry}>
      {(data) => {
        if (data.items.length === 0) {
          return (
            <Empty
              testId="talents-empty"
              message={filtered ? t('noResults', terms) : t('noTalents', terms)}
            />
          );
        }
        const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
        return (
          <>
            <TalentTable items={data.items} />
            {pages > 1 && (
              <nav aria-label={t('pagination', terms)} className="pager">
                <button
                  type="button"
                  disabled={search.page <= 1}
                  onClick={() => onPage(search.page - 1)}
                >
                  {t('previous')}
                </button>
                <span>{t('pageOf', { page: search.page, pages })}</span>
                <button
                  type="button"
                  disabled={search.page >= pages}
                  onClick={() => onPage(search.page + 1)}
                >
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

function TalentTable({ items }: { items: TalentSummary[] }) {
  const t = useTranslations('talentList');
  const terms = useTerms();
  const format = useFormatter();
  // Province names come from the app-session cache (INT-010.0, ambient); the code shows until then.
  const { state: provinces } = useProvinces();
  const provinceName = (code: string | null | undefined) => {
    if (!code) return '';
    if (provinces.status !== 'success') return code;
    return provinces.data.find((p) => p.code === code)?.name ?? code;
  };
  return (
    <TableScroll label={t('tableCaption', terms)}>
      <table className="data-table" data-testid="talents-table">
        <caption className="visually-hidden">{t('tableCaption', terms)}</caption>
        <thead>
          <tr>
            <th scope="col">{t('name')}</th>
            <th scope="col">{t('headline')}</th>
            <th scope="col">{t('phone')}</th>
            <th scope="col">{t('email')}</th>
            <th scope="col">{t('province')}</th>
            <th scope="col">{t('owner')}</th>
            <th scope="col">{t('reviewStatus')}</th>
            <th scope="col">{t('updatedAt')}</th>
          </tr>
        </thead>
        <tbody>
          {items.map((talent) => (
            <tr key={talent.id} data-testid="talent-row" data-talent-id={talent.id}>
              <th scope="row" data-testid="talent-name">
                <AppLink href={buildHref(TALENT_VIEW_PATH, { id: talent.id })}>
                  {talent.fullName}
                </AppLink>
              </th>
              <td data-testid="talent-headline" className="cell-wrap">
                {talent.headline ?? ''}
              </td>
              <td data-testid="talent-phone">{talent.primaryPhone ?? ''}</td>
              <td data-testid="talent-email">{talent.primaryEmail ?? ''}</td>
              <td data-testid="talent-province">{provinceName(talent.provinceCode)}</td>
              <td data-testid="talent-owner">{talent.owner.displayName}</td>
              <td>
                <span
                  className={`badge badge-review-${talent.reviewStatus}`}
                  data-testid="talent-review-status"
                  data-review-status={talent.reviewStatus}
                >
                  {t(talent.reviewStatus)}
                </span>
              </td>
              <td data-testid="talent-updated">
                <time dateTime={talent.updatedAt}>
                  {format.dateTime(new Date(talent.updatedAt), {
                    dateStyle: 'short',
                    timeStyle: 'short',
                  })}
                </time>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}
