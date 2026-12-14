'use client';
// INT-003.2 / FE-003 AC1: the Admin invites a user (email, name, role). The backend creates the
// user as `invited` and emails the first sign-in link (INT-003.3). The email stays in this form's
// state only: never in the URL or browser storage.
// CTO decision #22 (TC-014): a 503 from `inviteUser` means the user WAS added but the email could
// not be sent (a retry would get 409 EMAIL_ALREADY_EXISTS). So `inviteUser` is never retried
// automatically (no FE-020 AC7 one-retry here); the caller is told and refreshes the list.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { components } from '@tahub/contracts';
import { useTranslations } from '@/i18n';
import { apiClient } from '@/shell/api/client';
import { isServiceUnavailable, type ApiFailure } from '@/shell/api/failure';
import { runOnce } from '@/shell/api/useApiQuery';
import { FailureAlert } from './FailureAlert';

type User = components['schemas']['User'];
type Role = components['schemas']['Role'];

export const ROLES: readonly Role[] = ['ADMIN', 'RECRUITER'];

type Phase = { kind: 'idle' } | { kind: 'sending' } | { kind: 'error'; failure: ApiFailure };

export function InviteUserDialog({
  onClose,
  onInvited,
  onAddedWithoutEmail,
}: {
  onClose: () => void;
  onInvited: (user: User) => void;
  /** 503: the user was added, the invitation email was not sent (decision #22). */
  onAddedWithoutEmail: () => void;
}) {
  const t = useTranslations('users');
  const ref = useRef<HTMLDialogElement>(null);
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  // Least privilege until the Admin picks another role.
  const [role, setRole] = useState<Role>('RECRUITER');
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const busy = phase.kind === 'sending';

  // A modal dialog in the browser (focus kept inside, Escape closes); `open` where showModal is
  // missing (jsdom).
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
    return () => {
      if (typeof dialog.close === 'function' && dialog.open) dialog.close();
    };
  }, []);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setPhase({ kind: 'sending' });
    const outcome = await runOnce(() =>
      apiClient().POST('/users', {
        body: { email: email.trim(), displayName: displayName.trim(), role },
      }),
    );
    if (outcome.ok) onInvited(outcome.data);
    else if (isServiceUnavailable(outcome.failure)) onAddedWithoutEmail();
    else setPhase({ kind: 'error', failure: outcome.failure });
  }

  return (
    <dialog
      ref={ref}
      className="dialog"
      aria-labelledby="invite-user-title"
      aria-describedby="invite-user-intro"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
    >
      <form className="dialog-form" onSubmit={submit}>
        <h2 id="invite-user-title">{t('inviteTitle')}</h2>
        <p id="invite-user-intro">{t('inviteIntro')}</p>
        <label htmlFor="invite-email">{t('inviteEmail')}</label>
        <input
          id="invite-email"
          data-testid="invite-email"
          name="email"
          type="email"
          inputMode="email"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          required
          maxLength={254}
          autoFocus
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <label htmlFor="invite-name">{t('inviteName')}</label>
        <input
          id="invite-name"
          data-testid="invite-name"
          name="displayName"
          type="text"
          autoComplete="off"
          required
          maxLength={120}
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
        />
        <label htmlFor="invite-role">{t('inviteRole')}</label>
        <select
          id="invite-role"
          data-testid="invite-role"
          name="role"
          value={role}
          onChange={(e) => setRole(e.target.value as Role)}
        >
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {t(`role${r}`)}
            </option>
          ))}
        </select>
        {phase.kind === 'error' && <FailureAlert failure={phase.failure} />}
        <div className="dialog-actions">
          <button type="button" onClick={onClose} disabled={busy}>
            {t('cancel')}
          </button>
          <button
            type="submit"
            className="button-primary"
            data-testid="invite-submit"
            disabled={busy}
          >
            {busy ? t('inviteSending') : t('inviteSubmit')}
          </button>
        </div>
      </form>
    </dialog>
  );
}
