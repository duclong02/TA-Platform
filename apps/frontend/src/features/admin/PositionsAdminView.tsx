'use client';
// T-030 / FE-030 AC1 (Admin part), BE-020, INT-010.2: Admins add and edit positions, including a
// free-title position without a department code (BE-020 AC2). The list is the app-session position
// catalogue (INT-010.1, shared with the pickers); a save (`upsertPosition`) updates it in place, so
// every picker shows the change without another call.
import { ActionButton } from '@/shell/ActionButton';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useTranslations } from '@/i18n';
import { apiClient } from '@/shell/api/client';
import type { ApiFailure } from '@/shell/api/failure';
import { loadWithOneRetry, type Sleep } from '@/shell/api/useApiQuery';
import { TableScroll } from '@/shell/TableScroll';
import { QueryStateView, ServiceUnavailableBanner } from '@/states';
import {
  positionsCache,
  usePositions,
  type Position,
  type PositionCatalogue,
} from '@/features/pickers/catalogues';
import { FailureAlert } from '@/features/users/FailureAlert';
import { AdminOnly } from './AdminOnly';

export function PositionsAdminView({ sleep }: { sleep?: Sleep } = {}) {
  const t = useTranslations('adminPositions');
  return (
    <section aria-labelledby="positions-title" className="admin-page">
      <h1 id="positions-title">{t('title')}</h1>
      <AdminOnly>
        <PositionsAdmin sleep={sleep} />
      </AdminOnly>
    </section>
  );
}

type Editing = { mode: 'new' } | { mode: 'edit'; position: Position };

function PositionsAdmin({ sleep }: { sleep?: Sleep }) {
  const t = useTranslations('adminPositions');
  const { state, retry } = usePositions();
  const [editing, setEditing] = useState<Editing>();
  const [notice, setNotice] = useState<string>();
  /** The button that opened the form ("Add" or a row's "Edit"), to return to. */
  const opener = useRef<HTMLElement | null>(null);
  const open = (next: Editing, from: HTMLElement) => {
    opener.current = from;
    setNotice(undefined);
    setEditing(next);
  };
  const close = () => {
    setEditing(undefined);
    opener.current?.focus();
  };

  return (
    <>
      <div className="users-toolbar">
        <p>{t('intro')}</p>
        <button
          type="button"
          className="button-primary"
          data-testid="position-add"
          onClick={(e) => open({ mode: 'new' }, e.currentTarget)}
        >
          {t('add')}
        </button>
      </div>
      <div aria-live="polite">
        {notice && (
          <p role="status" className="notice" data-testid="position-saved">
            {notice}
          </p>
        )}
      </div>
      <QueryStateView state={state} onRetry={retry}>
        {(catalogue) => (
          <>
            {editing && (
              <PositionForm
                key={editing.mode === 'edit' ? editing.position.id : 'new'}
                catalogue={catalogue}
                editing={editing}
                sleep={sleep}
                onCancel={close}
                onSaved={(p) => {
                  close();
                  setNotice(t('saved', { title: p.title }));
                }}
              />
            )}
            <PositionTable
              catalogue={catalogue}
              onEdit={(position, from) => open({ mode: 'edit', position }, from)}
            />
          </>
        )}
      </QueryStateView>
    </>
  );
}

function PositionTable({
  catalogue,
  onEdit,
}: {
  catalogue: PositionCatalogue;
  onEdit: (p: Position, from: HTMLElement) => void;
}) {
  const t = useTranslations('adminPositions');
  const meaning = (list: PositionCatalogue['levels'], code: string | null | undefined) =>
    code ? (list.find((c) => c.code === code)?.meaning ?? '') : '';
  const rows = [...catalogue.items].sort((a, b) => a.title.localeCompare(b.title, 'vi'));
  return (
    <TableScroll label={t('tableCaption')}>
      <table className="data-table" data-testid="positions-table">
        <caption className="visually-hidden">{t('tableCaption')}</caption>
        <thead>
          <tr>
            <th scope="col">{t('positionTitle')}</th>
            <th scope="col">{t('level')}</th>
            <th scope="col">{t('department')}</th>
            <th scope="col">{t('actions')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => (
            <tr key={p.id} data-testid="position-row" data-position-id={p.id}>
              <th scope="row" data-testid="position-row-title">
                {p.title}
              </th>
              <td data-testid="position-row-level">
                {p.levelCode} <span className="hint">{meaning(catalogue.levels, p.levelCode)}</span>
              </td>
              <td data-testid="position-row-department">
                {p.departmentCode ? (
                  <>
                    {p.departmentCode}{' '}
                    <span className="hint">{meaning(catalogue.departments, p.departmentCode)}</span>
                  </>
                ) : (
                  <span className="hint">{t('noDepartment')}</span>
                )}
              </td>
              <td>
                <button
                  type="button"
                  data-testid="position-edit"
                  aria-label={t('editFor', { title: p.title })}
                  onClick={(e) => onEdit(p, e.currentTarget)}
                >
                  {t('edit')}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}

function PositionForm({
  catalogue,
  editing,
  onCancel,
  onSaved,
  sleep,
}: {
  catalogue: PositionCatalogue;
  editing: Editing;
  onCancel: () => void;
  onSaved: (p: Position) => void;
  sleep?: Sleep;
}) {
  const t = useTranslations('adminPositions');
  const ids = { level: useId(), department: useId(), title: useId() };
  const start = editing.mode === 'edit' ? editing.position : undefined;
  const [levelCode, setLevelCode] = useState(start?.levelCode ?? '');
  const [departmentCode, setDepartmentCode] = useState(start?.departmentCode ?? '');
  const [title, setTitle] = useState(start?.title ?? '');
  const [busy, setBusy] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [failure, setFailure] = useState<ApiFailure>();

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setFailure(undefined);
    // A new position gets a new id (create); an edit sends the version it was based on.
    const positionId = start?.id ?? crypto.randomUUID();
    const outcome = await loadWithOneRetry(
      () =>
        apiClient().PUT('/positions/{positionId}', {
          params: { path: { positionId } },
          body: {
            levelCode,
            departmentCode: departmentCode || null,
            title: title.trim(),
            ...(start ? { version: start.version } : {}),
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
    const saved = outcome.data;
    positionsCache.update((c) => ({
      ...c,
      items: c.items.some((p) => p.id === saved.id)
        ? c.items.map((p) => (p.id === saved.id ? saved : p))
        : [...c.items, saved],
    }));
    onSaved(saved);
  }

  const conflict = failure?.kind === 'http' && failure.body?.code === 'VERSION_CONFLICT';
  const first = useRef<HTMLSelectElement>(null);
  useEffect(() => first.current?.focus(), []);
  return (
    <form
      className="admin-form"
      data-testid="position-form"
      aria-labelledby="position-form-title"
      onSubmit={(e) => void submit(e)}
    >
      <h2 id="position-form-title">
        {start ? t('editTitle', { title: start.title }) : t('addTitle')}
      </h2>
      <div className="field-grid">
        <div className="field">
          <label htmlFor={ids.level}>{t('level')}</label>
          <select
            ref={first}
            id={ids.level}
            data-testid="position-level"
            required
            value={levelCode}
            onChange={(e) => setLevelCode(e.target.value)}
          >
            <option value="" disabled>
              {t('choose')}
            </option>
            {catalogue.levels.map((l) => (
              <option key={l.code} value={l.code}>
                {l.code} · {l.meaning}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor={ids.department}>{t('department')}</label>
          <select
            id={ids.department}
            data-testid="position-department"
            value={departmentCode}
            onChange={(e) => setDepartmentCode(e.target.value)}
          >
            <option value="">{t('noDepartment')}</option>
            {catalogue.departments.map((d) => (
              <option key={d.code} value={d.code}>
                {d.code} · {d.meaning}
              </option>
            ))}
          </select>
        </div>
        <div className="field field-wide">
          <label htmlFor={ids.title}>{t('positionTitle')}</label>
          <input
            id={ids.title}
            data-testid="position-title"
            type="text"
            required
            maxLength={200}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>
      </div>
      {unavailable && <ServiceUnavailableBanner />}
      {failure && (
        <FailureAlert
          failure={failure}
          action={
            conflict ? (
              <button
                type="button"
                onClick={() => {
                  positionsCache.reset();
                  positionsCache.load();
                  onCancel();
                }}
              >
                {t('reload')}
              </button>
            ) : undefined
          }
        />
      )}
      <div className="form-actions">
        <button type="button" onClick={onCancel} disabled={busy}>
          {t('cancel')}
        </button>
        <ActionButton
          type="submit"
          className="button-primary"
          data-testid="position-save"
          unavailable={busy || !levelCode || !title.trim()}
        >
          {busy ? t('saving') : t('save')}
        </ActionButton>
      </div>
    </form>
  );
}
