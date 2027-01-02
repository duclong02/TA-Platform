'use client';
// T-030 / FE-040 AC1, BE-010 AC5, INT-010.3: Admins edit the application status and channel lists:
// a Vietnamese and an English label per value, hide or show, add new values, remove values that
// are not in use. A value in use can be renamed or hidden but not deleted (no Remove control; the
// backend answers 409 VALUE_IN_USE as well). A save sends the whole list (`updateValueList`) with
// the version, and the app-session cache is updated so the pickers follow at once.
// CTO decision #25: the default status NEW can be renamed but never removed or hidden (no Remove
// control, the Hidden box is disabled; the backend answers 409 VALUE_IN_USE details.codes ["NEW"]).
import { ActionButton } from '@/shell/ActionButton';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useTranslations } from '@/i18n';
import { apiClient } from '@/shell/api/client';
import type { ApiFailure } from '@/shell/api/failure';
import { loadWithOneRetry, type Sleep } from '@/shell/api/useApiQuery';
import { TableScroll } from '@/shell/TableScroll';
import { QueryStateView, ServiceUnavailableBanner } from '@/states';
import {
  useValueLists,
  valueListsCache,
  type ValueList,
  type ValueListItem,
} from '@/features/pickers/catalogues';
import { FailureAlert } from '@/features/users/FailureAlert';
import { AdminOnly } from './AdminOnly';

type Kind = 'status' | 'channel';
type Row = ValueListItem & { _key: string; isNew: boolean };

export const CODE_PATTERN = /^[A-Z][A-Z0-9_]{0,39}$/;
/** Decision #25: the default status of a new application. */
export const DEFAULT_STATUS_CODE = 'NEW';
const isDefaultStatus = (kind: Kind, r: Row) =>
  kind === 'status' && !r.isNew && r.code === DEFAULT_STATUS_CODE;

export function ValueListsAdminView({ sleep }: { sleep?: Sleep } = {}) {
  const t = useTranslations('adminLists');
  return (
    <section aria-labelledby="lists-title" className="admin-page">
      <h1 id="lists-title">{t('title')}</h1>
      <AdminOnly>
        <ListsAdmin sleep={sleep} />
      </AdminOnly>
    </section>
  );
}

function ListsAdmin({ sleep }: { sleep?: Sleep }) {
  const t = useTranslations('adminLists');
  const { state, retry } = useValueLists();
  // Kept here: a saved list re-mounts its editor (new version).
  const [savedKind, setSavedKind] = useState<Kind | null>(null);
  return (
    <>
      <p>{t('intro')}</p>
      <QueryStateView state={state} onRetry={retry}>
        {(lists) => (
          <>
            {(['status', 'channel'] as const).map((kind) => (
              <ListEditor
                key={`${kind}-${lists[kind].version}`}
                list={lists[kind]}
                kind={kind}
                sleep={sleep}
                saved={savedKind === kind}
                setSaved={(v) => setSavedKind(v ? kind : null)}
              />
            ))}
          </>
        )}
      </QueryStateView>
    </>
  );
}

let rowCounter = 0;
const toRows = (list: ValueList): Row[] =>
  [...list.values]
    .map((v, i) => ({ v, i }))
    .sort((a, b) => (a.v.sortOrder ?? a.i) - (b.v.sortOrder ?? b.i) || a.i - b.i)
    .map(({ v }) => ({ ...v, _key: `r${++rowCounter}`, isNew: false }));

function ListEditor({
  list,
  kind,
  sleep,
  saved,
  setSaved,
}: {
  list: ValueList;
  kind: Kind;
  sleep?: Sleep;
  saved: boolean;
  setSaved: (saved: boolean) => void;
}) {
  const t = useTranslations('adminLists');
  const headingId = useId();
  const [rows, setRows] = useState<Row[]>(() => toRows(list));
  const [busy, setBusy] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [failure, setFailure] = useState<ApiFailure>();
  // A save redraws the whole editor, button and all: the focus it had goes to "Saved".
  const notice = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (saved && document.activeElement === document.body) notice.current?.focus();
  }, [saved]);

  const update = (key: string, changes: Partial<Row>) => {
    setSaved(false);
    setRows((rs) => rs.map((r) => (r._key === key ? { ...r, ...changes } : r)));
  };

  const codes = rows.map((r) => r.code);
  const invalidCode = rows.some((r) => r.isNew && !CODE_PATTERN.test(r.code));
  const duplicateCode = new Set(codes).size !== codes.length;
  const blankLabel = rows.some((r) => !r.label_vi.trim() || !r.label_en.trim());
  const valid = rows.length > 0 && !invalidCode && !duplicateCode && !blankLabel;

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || !valid) return;
    setBusy(true);
    setFailure(undefined);
    setSaved(false);
    const outcome = await loadWithOneRetry(
      () =>
        apiClient().PUT('/value-lists/{kind}', {
          params: { path: { kind } },
          body: {
            version: list.version,
            values: rows.map((r) => ({
              code: r.code,
              label_vi: r.label_vi.trim(),
              label_en: r.label_en.trim(),
              hidden: r.hidden,
            })),
          },
        }),
      { sleep, onUnavailable: () => setUnavailable(true) },
    );
    setUnavailable(false);
    setBusy(false);
    if (!outcome.ok) {
      setFailure(outcome.failure);
      return;
    }
    // The editor re-mounts with the new version (key) and shows the saved list.
    setSaved(true);
    valueListsCache.update((lists) => ({ ...lists, [kind]: outcome.data }));
  }

  const conflict = failure?.kind === 'http' && failure.body?.code === 'VERSION_CONFLICT';
  return (
    <form
      className="profile-group admin-list"
      data-testid={`value-list-${kind}`}
      aria-labelledby={headingId}
      onSubmit={(e) => void submit(e)}
    >
      <h2 id={headingId}>{t(kind)}</h2>
      <TableScroll label={t(kind)}>
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">{t('code')}</th>
              <th scope="col">{t('labelVi')}</th>
              <th scope="col">{t('labelEn')}</th>
              <th scope="col">{t('hidden')}</th>
              <th scope="col">{t('actions')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const isDefault = isDefaultStatus(kind, r);
              return (
                <tr key={r._key} data-testid="value-row" data-code={r.code}>
                  <td>
                    {r.isNew ? (
                      <input
                        type="text"
                        data-testid="value-code"
                        aria-label={t('code')}
                        aria-invalid={!CODE_PATTERN.test(r.code) || undefined}
                        required
                        maxLength={40}
                        autoCapitalize="characters"
                        value={r.code}
                        onChange={(e) => update(r._key, { code: e.target.value.toUpperCase() })}
                      />
                    ) : (
                      <code>{r.code}</code>
                    )}
                  </td>
                  <td>
                    <input
                      type="text"
                      data-testid="value-label-vi"
                      aria-label={t('labelViFor', { code: r.code || '…' })}
                      required
                      maxLength={100}
                      value={r.label_vi}
                      onChange={(e) => update(r._key, { label_vi: e.target.value })}
                    />
                  </td>
                  <td>
                    <input
                      type="text"
                      data-testid="value-label-en"
                      aria-label={t('labelEnFor', { code: r.code || '…' })}
                      required
                      maxLength={100}
                      value={r.label_en}
                      onChange={(e) => update(r._key, { label_en: e.target.value })}
                    />
                  </td>
                  <td>
                    <label className="check-target">
                      <input
                        type="checkbox"
                        data-testid="value-hidden"
                        aria-label={t('hideFor', { code: r.code || '…' })}
                        checked={r.hidden}
                        disabled={isDefault}
                        aria-describedby={isDefault ? `${headingId}-default` : undefined}
                        onChange={(e) => update(r._key, { hidden: e.target.checked })}
                      />
                    </label>
                  </td>
                  <td>
                    {isDefault ? (
                      <span
                        className="hint"
                        id={`${headingId}-default`}
                        data-testid="value-default"
                      >
                        {t('defaultStatus')}
                      </span>
                    ) : r.inUse ? (
                      <span className="hint" data-testid="value-in-use">
                        {t('inUse')}
                      </span>
                    ) : (
                      <button
                        type="button"
                        data-testid="value-delete"
                        aria-label={t('removeFor', { code: r.code || '…' })}
                        onClick={() => {
                          setSaved(false);
                          setRows((rs) => rs.filter((x) => x._key !== r._key));
                        }}
                      >
                        {t('remove')}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </TableScroll>
      {invalidCode && <p className="hint">{t('codeRule')}</p>}
      {duplicateCode && <p className="hint">{t('codeDuplicate')}</p>}
      {unavailable && <ServiceUnavailableBanner />}
      {failure && (
        <FailureAlert
          failure={failure}
          action={
            conflict ? (
              <button
                type="button"
                onClick={() => {
                  valueListsCache.reset();
                  valueListsCache.load();
                }}
              >
                {t('reload')}
              </button>
            ) : undefined
          }
        />
      )}
      <div aria-live="polite">
        {saved && (
          <p ref={notice} tabIndex={-1} role="status" className="notice" data-testid="list-saved">
            {t('saved')}
          </p>
        )}
      </div>
      <div className="form-actions">
        <button
          type="button"
          data-testid="value-add"
          onClick={() => {
            setSaved(false);
            setRows((rs) => [
              ...rs,
              {
                code: '',
                label_vi: '',
                label_en: '',
                hidden: false,
                inUse: false,
                _key: `r${++rowCounter}`,
                isNew: true,
              },
            ]);
          }}
        >
          {t('addValue')}
        </button>
        <ActionButton
          type="submit"
          className="button-primary"
          data-testid="value-list-save"
          unavailable={busy || !valid}
        >
          {busy ? t('saving') : t('save')}
        </ActionButton>
      </div>
    </form>
  );
}
