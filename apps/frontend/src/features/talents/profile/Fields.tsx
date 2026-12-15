'use client';
// Labelled form controls of the talent form (one label per control, mobile-friendly sizes).
import { useId, type ReactNode } from 'react';

type Base = {
  label: string;
  testId?: string;
  /** `data-field`: the contract field name (E2E selector contract, T-021). */
  field?: string;
  className?: string;
};

export function TextField({
  label,
  value,
  onChange,
  testId,
  field,
  type = 'text',
  required,
  maxLength,
  inputMode,
  autoComplete = 'off',
  className,
}: Base & {
  value: string;
  onChange: (v: string) => void;
  type?: 'text' | 'email' | 'tel' | 'month' | 'date' | 'number';
  required?: boolean;
  maxLength?: number;
  inputMode?: 'text' | 'email' | 'tel' | 'numeric';
  autoComplete?: string;
}) {
  const id = useId();
  return (
    <div className={`field ${className ?? ''}`}>
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        data-testid={testId}
        data-field={field}
        type={type}
        value={value}
        required={required}
        maxLength={maxLength}
        inputMode={inputMode}
        autoComplete={autoComplete}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

export function TextArea({
  label,
  value,
  onChange,
  testId,
  field,
  maxLength,
  rows = 4,
  className,
}: Base & { value: string; onChange: (v: string) => void; maxLength?: number; rows?: number }) {
  const id = useId();
  return (
    <div className={`field field-wide ${className ?? ''}`}>
      <label htmlFor={id}>{label}</label>
      <textarea
        id={id}
        data-testid={testId}
        data-field={field}
        value={value}
        rows={rows}
        maxLength={maxLength}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

export function SelectField<V extends string>({
  label,
  value,
  onChange,
  options,
  testId,
  field,
  noneLabel,
  className,
}: Base & {
  value: V | null | undefined;
  onChange: (v: V | null) => void;
  options: readonly { value: V; label: string }[];
  /** Offer an empty choice with this label (otherwise the value must be one of the options). */
  noneLabel?: string;
}) {
  const id = useId();
  return (
    <div className={`field ${className ?? ''}`}>
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        data-testid={testId}
        data-field={field}
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value === '' ? null : (e.target.value as V))}
      >
        {(noneLabel !== undefined || !value) && <option value="">{noneLabel ?? '—'}</option>}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

export function CheckboxField({
  label,
  checked,
  onChange,
  testId,
  field,
}: Base & { checked: boolean; onChange: (v: boolean) => void }) {
  const id = useId();
  return (
    <div className="field field-check">
      <input
        id={id}
        type="checkbox"
        data-testid={testId}
        data-field={field}
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <label htmlFor={id}>{label}</label>
    </div>
  );
}

/** A picker from T-031 in the field grid. */
export function PickerField({ children }: { children: ReactNode }) {
  return <div className="field">{children}</div>;
}
