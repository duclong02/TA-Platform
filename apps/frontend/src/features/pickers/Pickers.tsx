'use client';
// T-031 / FE-030 AC1 (picking), BR-015: reusable pickers for application status, channel, province
// and position, for the talent and application forms (T-028, T-029). Their data comes from the
// app-session caches (INT-010.0 / INT-010.1, loaded once). Hidden status/channel values are not
// offered for a new choice; a value that is already set still shows, marked hidden (TC-025).
import type { ReactNode } from 'react';
import { useLocale, useTranslations } from '@/i18n';
import type { QueryState } from '@/shell/api/useApiQuery';
import { ServiceUnavailableBanner, useFailureMessage } from '@/states';
import type { ApiFailure } from '@/shell/api/failure';
import {
  usePositions,
  useProvinces,
  useValueLists,
  type Position,
  type ValueListItem,
} from './catalogues';

export type PickerProps = {
  /** id of the select; the label points to it. */
  id: string;
  /** Visible label; defaults to the picker's own. */
  label?: string;
  value: string | null;
  onChange: (value: string | null) => void;
  /** Required: no "none" choice (a placeholder until something is chosen). */
  required?: boolean;
  disabled?: boolean;
};

type Option = { value: string; label: string };

function PickerError({ failure, onRetry }: { failure: ApiFailure; onRetry: () => void }) {
  const t = useTranslations('states');
  const message = useFailureMessage(failure);
  return (
    <div role="alert" className="picker-error">
      <span>{message}</span>{' '}
      <button type="button" onClick={onRetry}>
        {t('retry')}
      </button>
    </div>
  );
}

function CatalogueSelect<T>({
  id,
  label,
  value,
  onChange,
  required,
  disabled,
  state,
  retry,
  options,
  testId,
}: PickerProps & {
  label: string;
  state: QueryState<T>;
  retry: () => void;
  options: (data: T) => Option[];
  testId: string;
}) {
  const t = useTranslations('pickers');
  let body: ReactNode;
  let list: Option[] = [];
  if (state.status === 'success') list = options(state.data);
  if (value && state.status === 'success' && !list.some((o) => o.value === value)) {
    // A code the catalogue does not know (any more): keep it visible rather than drop it.
    list = [{ value, label: value }, ...list];
  }
  const ready = state.status === 'success';
  const select = (
    <select
      id={id}
      data-testid={testId}
      value={ready ? (value ?? '') : ''}
      required={required}
      disabled={disabled || !ready}
      aria-busy={!ready || undefined}
      onChange={(e) => onChange(e.target.value === '' ? null : e.target.value)}
    >
      {!ready ? (
        <option value="">{t('loading')}</option>
      ) : required ? (
        <option value="" disabled>
          {t('choose')}
        </option>
      ) : (
        <option value="">{t('none')}</option>
      )}
      {list.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
  if (state.status === 'error') body = <PickerError failure={state.failure} onRetry={retry} />;
  else if (state.status === 'unavailable') body = <ServiceUnavailableBanner />;
  return (
    <div className="picker">
      <label htmlFor={id}>{label}</label>
      {select}
      {body}
    </div>
  );
}

/** Value-list options: visible values in list order, plus the current value even when hidden. */
export function valueListOptions(
  values: readonly ValueListItem[],
  current: string | null,
  locale: 'vi' | 'en',
  hiddenLabel: (label: string) => string,
): Option[] {
  return values
    .filter((v) => !v.hidden || v.code === current)
    .map((v, i) => ({ v, i }))
    .sort((a, b) => (a.v.sortOrder ?? a.i) - (b.v.sortOrder ?? b.i) || a.i - b.i)
    .map(({ v }) => {
      const label = locale === 'en' ? v.label_en : v.label_vi;
      return { value: v.code, label: v.hidden ? hiddenLabel(label) : label };
    });
}

function ValueListPicker({ kind, ...props }: PickerProps & { kind: 'status' | 'channel' }) {
  const t = useTranslations('pickers');
  const locale = useLocale();
  const { state, retry } = useValueLists();
  return (
    <CatalogueSelect
      {...props}
      label={props.label ?? t(kind)}
      state={state}
      retry={retry}
      testId={`picker-${kind}`}
      options={(data) =>
        valueListOptions(data[kind].values, props.value, locale, (label) => t('hidden', { label }))
      }
    />
  );
}

/** Application status (BR-015, Q-043). */
export function StatusPicker(props: PickerProps) {
  return <ValueListPicker kind="status" {...props} />;
}

/** Application channel (BR-015, Q-043). */
export function ChannelPicker(props: PickerProps) {
  return <ValueListPicker kind="channel" {...props} />;
}

/** Province from the official post-2025 list (BR-015); the value is the province code. */
export function ProvincePicker(props: PickerProps) {
  const t = useTranslations('pickers');
  const { state, retry } = useProvinces();
  return (
    <CatalogueSelect
      {...props}
      label={props.label ?? t('province')}
      state={state}
      retry={retry}
      testId="picker-province"
      options={(items) => items.map((p) => ({ value: p.code, label: p.name }))}
    />
  );
}

/** "Title (LEVEL · DEPARTMENT)"; a free-title position has no department code (BE-020 AC2). */
export function positionLabel(p: Position): string {
  const codes = [p.levelCode, p.departmentCode].filter(Boolean).join(' · ');
  return codes ? `${p.title} (${codes})` : p.title;
}

/** Position for an application (FE-030 AC1); the value is the position id. */
export function PositionPicker(props: PickerProps) {
  const t = useTranslations('pickers');
  const { state, retry } = usePositions();
  return (
    <CatalogueSelect
      {...props}
      label={props.label ?? t('position')}
      state={state}
      retry={retry}
      testId="picker-position"
      options={(data) =>
        [...data.items]
          .sort((a, b) => a.title.localeCompare(b.title, 'vi'))
          .map((p) => ({ value: p.id, label: positionLabel(p) }))
      }
    />
  );
}
