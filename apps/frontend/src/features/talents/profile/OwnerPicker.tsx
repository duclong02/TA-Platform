'use client';
// FE-011 AC2 / INT-004.5: reassign the owner. `listUsers` is called only when the picker is opened
// (TC-133: never on page load, so it is no extra call in INT-004.2); Recruiters may read the list
// (Q-051, BE-001 AC5). Active users are offered; the current owner always stays visible.
import { useId, useRef, useState, type KeyboardEvent } from 'react';
import type { components } from '@tahub/contracts';
import { useTranslations } from '@/i18n';
import { apiClient } from '@/shell/api/client';
import { loadWithOneRetry, type QueryState, type Sleep } from '@/shell/api/useApiQuery';
import { ErrorState, ServiceUnavailableBanner } from '@/states';

type User = components['schemas']['User'];
type UserRef = components['schemas']['UserRef'];

const PAGE_SIZE = 100;

async function loadAllUsers(sleep?: Sleep, onUnavailable?: (s: number) => void) {
  const users: User[] = [];
  for (let page = 1; ; page++) {
    const outcome = await loadWithOneRetry(
      () => apiClient().GET('/users', { params: { query: { page, pageSize: PAGE_SIZE } } }),
      { sleep, onUnavailable },
    );
    if (!outcome.ok) return outcome;
    users.push(...outcome.data.items);
    if (users.length >= outcome.data.total || outcome.data.items.length === 0) {
      return { ok: true as const, data: users };
    }
  }
}

export function OwnerPicker({
  owner,
  value,
  onChange,
  disabled,
  sleep,
}: {
  /** The saved owner. */
  owner: UserRef;
  /** The chosen owner id (the saved one until changed). */
  value: string | null;
  onChange: (id: string, user: UserRef) => void;
  disabled?: boolean;
  sleep?: Sleep;
}) {
  const t = useTranslations('talentProfile');
  const listId = useId();
  const labelId = useId();
  const [state, setState] = useState<QueryState<User[]> | { status: 'closed' }>({
    status: 'closed',
  });
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  /** The list goes away with the focus in it: back to the button that opened it. */
  const close = () => {
    setOpen(false);
    button.current?.focus();
  };
  const [chosen, setChosen] = useState<UserRef>(owner);
  const current = value && value !== owner.id && chosen.id === value ? chosen : owner;

  async function load() {
    setState({ status: 'loading' });
    const outcome = await loadAllUsers(sleep, (s) =>
      setState({ status: 'unavailable', retryAfterSeconds: s }),
    );
    setState(
      outcome.ok
        ? { status: 'success', data: outcome.data }
        : { status: 'error', failure: outcome.failure },
    );
  }

  function toggle() {
    if (open) {
      setOpen(false);
      return;
    }
    setOpen(true);
    // The users are loaded on the first opening only (TC-133: one listUsers).
    if (state.status === 'closed' || state.status === 'error') void load();
  }

  function pick(user: UserRef) {
    setChosen(user);
    close();
    onChange(user.id, user);
  }

  const options: UserRef[] =
    state.status === 'success'
      ? (() => {
          const active = state.data
            .filter((u) => u.status === 'active')
            .map((u) => ({ id: u.id, displayName: u.displayName }));
          return active.some((u) => u.id === current.id) ? active : [current, ...active];
        })()
      : [];

  function onOptionKey(e: KeyboardEvent<HTMLLIElement>, user: UserRef) {
    const items = [
      ...(e.currentTarget.parentElement?.querySelectorAll<HTMLElement>('[role="option"]') ?? []),
    ];
    const i = items.indexOf(e.currentTarget);
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      pick(user);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      items[Math.min(i + 1, items.length - 1)]?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      items[Math.max(i - 1, 0)]?.focus();
    } else if (e.key === 'Escape') {
      close();
    }
  }

  return (
    <div className="field owner-picker">
      <span className="field-label" id={labelId}>
        {t('owner')}
      </span>
      <div className="owner-current">
        <span data-testid="talent-owner">{current.displayName}</span>{' '}
        <button
          ref={button}
          type="button"
          data-testid="owner-picker"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          disabled={disabled || state.status === 'loading' || state.status === 'unavailable'}
          onClick={toggle}
        >
          {state.status === 'loading' ? t('loadingUsers') : t('changeOwner')}
        </button>
      </div>
      {open && state.status === 'success' && (
        <ul id={listId} role="listbox" aria-labelledby={labelId} className="owner-options">
          {options.map((u) => (
            <li
              key={u.id}
              role="option"
              tabIndex={0}
              aria-selected={u.id === current.id}
              data-testid="owner-option"
              data-user-id={u.id}
              onClick={() => pick(u)}
              onKeyDown={(e) => onOptionKey(e, u)}
            >
              {u.displayName}
            </li>
          ))}
        </ul>
      )}
      {state.status === 'unavailable' && <ServiceUnavailableBanner />}
      {state.status === 'error' && <ErrorState failure={state.failure} onRetry={load} />}
    </div>
  );
}
