'use client';
// T-019 / FE-003: Admin user management (INT-003). The page is Admin-only (BR-002): a Recruiter
// gets the permission-denied state without any API call (FE-003 AC2), although the backend lets
// Recruiters read the list for the owner picker (BE-001 AC5, Q-051). The backend enforces the role
// on every write as well (BE-003). Calls: `listUsers` (INT-003.1), `inviteUser` (INT-003.2),
// `updateUser` (INT-003.4); a refused change (`LAST_ADMIN`, INT-003.4x) shows the server's message
// and the row keeps the saved value (FE-003 AC3). Emails never go into the URL (only `page` would).
import { ActionButton, useHeldDisabled } from '@/shell/ActionButton';
import { useRef, useState } from 'react';
import type { components } from '@tahub/contracts';
import { useTranslations } from '@/i18n';
import { apiClient } from '@/shell/api/client';
import type { ApiFailure } from '@/shell/api/failure';
import { loadWithOneRetry, useApiQuery, type Sleep } from '@/shell/api/useApiQuery';
import { useSession } from '@/shell/session/session';
import { TableScroll } from '@/shell/TableScroll';
import { PermissionDenied, QueryStateView, ServiceUnavailableBanner } from '@/states';
import { FailureAlert } from './FailureAlert';
import { InviteUserDialog, ROLES } from './InviteUserDialog';

type User = components['schemas']['User'];
type Role = components['schemas']['Role'];
type UserChange = { role: Role } | { status: 'active' | 'deactivated' };

export const USERS_PAGE_SIZE = 25;

export function UsersView({ sleep }: { sleep?: Sleep } = {}) {
  const t = useTranslations('users');
  const { state } = useSession();
  const [page, setPage] = useState(1);
  const isAdmin = state.status === 'signedIn' && state.session.user.role === 'ADMIN';
  return (
    <section aria-labelledby="users-title" className="users">
      <h1 id="users-title">{t('title')}</h1>
      {isAdmin ? (
        <UserList key={page} page={page} onPage={setPage} sleep={sleep} />
      ) : (
        <PermissionDenied />
      )}
    </section>
  );
}

type Notice =
  { key: 'saved'; email: string } | { key: 'invited'; name: string } | { key: 'inviteEmailFailed' };

function UserList({
  page,
  onPage,
  sleep,
}: {
  page: number;
  onPage: (page: number) => void;
  sleep?: Sleep;
}) {
  const t = useTranslations('users');
  const { state: session, signedIn } = useSession();
  const { state, retry } = useApiQuery(
    () => apiClient().GET('/users', { params: { query: { page, pageSize: USERS_PAGE_SIZE } } }),
    { sleep },
  );
  // Server answers to this page's changes, on top of the loaded page (no reload, INT-003 order).
  const [saved, setSaved] = useState<Record<string, User>>({});
  const [added, setAdded] = useState<User[]>([]);
  const [busyId, setBusyId] = useState<string>();
  const [unavailable, setUnavailable] = useState(false);
  const [failure, setFailure] = useState<ApiFailure>();
  const [notice, setNotice] = useState<Notice>();
  const [inviting, setInviting] = useState(false);

  function reload() {
    setSaved({});
    setAdded([]);
    setFailure(undefined);
    setNotice(undefined);
    retry();
  }

  async function change(user: User, changes: UserChange) {
    if (busyId) return;
    setBusyId(user.id);
    setFailure(undefined);
    setNotice(undefined);
    const outcome = await loadWithOneRetry(
      () =>
        apiClient().PATCH('/users/{userId}', {
          params: { path: { userId: user.id } },
          body: { version: user.version, ...changes },
        }),
      { sleep, onUnavailable: () => setUnavailable(true) },
    );
    setUnavailable(false);
    setBusyId(undefined);
    if (!outcome.ok) {
      setFailure(outcome.failure);
      return;
    }
    const updated = outcome.data;
    setSaved((m) => ({ ...m, [updated.id]: updated }));
    setNotice({ key: 'saved', email: updated.email });
    // The Admin changed their own account (e.g. now a Recruiter): the shell follows at once.
    if (session.status === 'signedIn' && session.session.user.id === updated.id) {
      signedIn({ ...session.session, user: updated });
    }
  }

  const inviteButton = useRef<HTMLButtonElement>(null);
  const closeInvite = () => setInviting(false);

  return (
    <>
      <div className="users-toolbar">
        <p>{t('intro')}</p>
        <button
          ref={inviteButton}
          type="button"
          className="button-primary"
          data-testid="invite-user"
          onClick={() => {
            setNotice(undefined);
            setInviting(true);
          }}
        >
          {t('invite')}
        </button>
      </div>
      {notice?.key === 'inviteEmailFailed' && (
        <div role="alert" className="banner banner-unavailable">
          {t('inviteEmailFailed')}
        </div>
      )}
      <div aria-live="polite">
        {notice && notice.key !== 'inviteEmailFailed' && (
          <p role="status" className="notice">
            {notice.key === 'saved'
              ? t('saved', { email: notice.email })
              : t('invited', { name: notice.name })}
          </p>
        )}
      </div>
      {unavailable && <ServiceUnavailableBanner />}
      {failure && (
        <FailureAlert
          failure={failure}
          action={
            failure.kind === 'http' && failure.body?.code === 'VERSION_CONFLICT' ? (
              <button type="button" onClick={reload}>
                {t('reload')}
              </button>
            ) : undefined
          }
        />
      )}
      <QueryStateView state={state} onRetry={retry}>
        {(data) => {
          const rows = [...data.items, ...added].map((u) => saved[u.id] ?? u);
          const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
          return (
            <>
              <TableScroll label={t('tableCaption')}>
                <table className="data-table" data-testid="users-table">
                  <caption className="visually-hidden">{t('tableCaption')}</caption>
                  <thead>
                    <tr>
                      <th scope="col">{t('email')}</th>
                      <th scope="col">{t('name')}</th>
                      <th scope="col">{t('role')}</th>
                      <th scope="col">{t('status')}</th>
                      <th scope="col">{t('actions')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((user) => (
                      <UserRow
                        key={user.id}
                        user={user}
                        busy={busyId === user.id}
                        locked={busyId !== undefined}
                        onChange={(c) => void change(user, c)}
                      />
                    ))}
                  </tbody>
                </table>
              </TableScroll>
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
      {inviting && (
        <InviteUserDialog
          returnTo={inviteButton}
          onClose={closeInvite}
          onAddedWithoutEmail={() => {
            closeInvite();
            reload();
            setNotice({ key: 'inviteEmailFailed' });
          }}
          onInvited={(user) => {
            setAdded((list) => [...list, user]);
            setNotice({ key: 'invited', name: user.displayName });
            closeInvite();
          }}
        />
      )}
    </>
  );
}

function UserRow({
  user,
  busy,
  locked,
  onChange,
}: {
  user: User;
  busy: boolean;
  locked: boolean;
  onChange: (change: UserChange) => void;
}) {
  const t = useTranslations('users');
  const deactivated = user.status === 'deactivated';
  const roleLock = useHeldDisabled(locked);
  return (
    <tr data-testid="user-row" aria-busy={busy || undefined}>
      <td data-testid="user-email">{user.email}</td>
      <td data-testid="user-name">{user.displayName}</td>
      <td data-testid="user-role" data-role={user.role}>
        <select
          data-testid="user-role-select"
          aria-label={t('roleFor', { email: user.email })}
          value={user.role}
          {...roleLock}
          onChange={(e) => {
            if (!locked) onChange({ role: e.target.value as Role });
          }}
        >
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {t(`role${r}`)}
            </option>
          ))}
        </select>
      </td>
      <td>
        <span
          className={`badge badge-${user.status}`}
          data-testid="user-status"
          data-status={user.status}
        >
          {t(`status${user.status}`)}
        </span>
      </td>
      <td>
        {deactivated ? (
          <ActionButton
            data-testid="user-reactivate"
            aria-label={t('reactivateFor', { email: user.email })}
            unavailable={locked}
            onClick={() => onChange({ status: 'active' })}
          >
            {busy ? t('saving') : t('reactivate')}
          </ActionButton>
        ) : (
          <ActionButton
            data-testid="user-deactivate"
            aria-label={t('deactivateFor', { email: user.email })}
            unavailable={locked}
            onClick={() => onChange({ status: 'deactivated' })}
          >
            {busy ? t('saving') : t('deactivate')}
          </ActionButton>
        )}
      </td>
    </tr>
  );
}
