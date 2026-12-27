'use client';
// FE-011 AC2: a repeating group (contacts, experience, education, skills, certificates/awards,
// applications) with add, edit and remove.
import { useRef, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { useTranslations } from '@/i18n';
import { newKey, type Keyed } from './model';

export function RepeatingGroup<T extends object>({
  id,
  title,
  items,
  onChange,
  create,
  renderItem,
  itemLabel,
  disabled,
  maxItems,
}: {
  /** Section name: `section-<id>` (E2E selector contract). */
  id: string;
  title: string;
  items: Keyed<T>[];
  onChange: (items: Keyed<T>[]) => void;
  create: () => T;
  renderItem: (item: Keyed<T>, update: (changes: Partial<T>) => void, index: number) => ReactNode;
  /** Accessible name of one entry, e.g. "Contact 2". */
  itemLabel: (index: number) => string;
  disabled?: boolean;
  /** No "add" once the group holds this many entries (e.g. the one application of an approval). */
  maxItems?: number;
}) {
  const t = useTranslations('talentProfile');
  const add = useRef<HTMLButtonElement>(null);
  const update = (key: string) => (changes: Partial<T>) =>
    onChange(items.map((it) => (it._key === key ? { ...it, ...changes } : it)));
  return (
    <section
      aria-labelledby={`${id}-title`}
      className="profile-group"
      data-testid={`section-${id}`}
    >
      <h2 id={`${id}-title`}>{title}</h2>
      {items.length === 0 && <p className="hint">{t('noEntries')}</p>}
      <ol className="group-items">
        {items.map((item, index) => (
          <li key={item._key} data-testid="group-item">
            <fieldset disabled={disabled}>
              <legend>{itemLabel(index + 1)}</legend>
              <div className="field-grid">{renderItem(item, update(item._key), index)}</div>
              <button
                type="button"
                className="button-remove"
                data-testid="group-remove"
                onClick={() => {
                  // "Add" is there at once, or again after this removal (`maxItems`).
                  flushSync(() => onChange(items.filter((it) => it._key !== item._key)));
                  add.current?.focus();
                }}
              >
                {t('remove', { item: itemLabel(index + 1) })}
              </button>
            </fieldset>
          </li>
        ))}
      </ol>
      {(maxItems === undefined || items.length < maxItems) && (
        <button
          ref={add}
          type="button"
          data-testid="group-add"
          disabled={disabled}
          onClick={() => onChange([...items, { ...create(), _key: newKey() }])}
        >
          {t('add', { group: title })}
        </button>
      )}
    </section>
  );
}
