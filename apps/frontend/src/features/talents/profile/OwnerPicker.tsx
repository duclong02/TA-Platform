'use client';
// FE-011 AC2 / INT-004.5: reassign the owner. `listUsers` is called only when the picker is opened
// (TC-133: never on page load, so it is no extra call in INT-004.2); Recruiters may read the list
// (Q-051, BE-001 AC5). Active users are offered; the current owner always stays visible.
import { useId, useState } from 'react';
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
  const id = useId();
  const [state, setState] = useState<QueryState<User[]> | { status: 'closed' }>({
    status: 'closed',
  });
  const [chosen, setChosen] = useState<UserRef>(owner);

  async function open() {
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

  const current = value && value !== owner.id && chosen.id === value ? chosen : owner;

  if (state.status !== 'success') {
    return (
      <div className="field owner-picker">
        <span className="field-label">{t('owner')}</span>
        <div className="owner-current">
          <span data-testid="talent-owner">{current.displayName}</span>{' '}
          <button
            type="button"
            data-testid="owner-change"
            disabled={disabled || state.status === 'loading' || state.status === 'unavailable'}
            onClick={() => void open()}
          >
            {state.status === 'loading' ? t('loadingUsers') : t('changeOwner')}
          </button>
        </div>
        {state.status === 'unavailable' && <ServiceUnavailableBanner />}
        {state.status === 'error' && <ErrorState failure={state.failure} onRetry={open} />}
      </div>
    );
  }

  const active = state.data.filter((u) => u.status === 'active');
  const options = active.some((u) => u.id === current.id)
    ? active
    : [{ id: current.id, displayName: current.displayName } as User, ...active];
  return (
    <div className="field owner-picker">
      <label htmlFor={id}>{t('owner')}</label>
      <select
        id={id}
        data-testid="owner-select"
        value={current.id}
        disabled={disabled}
        onChange={(e) => {
          const user = options.find((u) => u.id === e.target.value);
          if (!user) return;
          const ref = { id: user.id, displayName: user.displayName };
          setChosen(ref);
          onChange(user.id, ref);
        }}
      >
        {options.map((u) => (
          <option key={u.id} value={u.id}>
            {u.displayName}
          </option>
        ))}
      </select>
    </div>
  );
}
