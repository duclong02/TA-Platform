'use client';
// T-050 / FE-011 AC4, INT-009.1, BR-002: "Delete permanently" on the profile, Admins only (absent
// for Recruiters; the backend enforces the role too, BE-003). The Admin types a short fixed word
// shown in the dialog, then `deleteTalent` is sent; after 204 the app goes back to the talent list,
// which loads again. `router.replace`, so Back does not return to the deleted talent's page.
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTerms, useTranslations } from '@/i18n';
import { apiClient } from '@/shell/api/client';
import type { ApiFailure } from '@/shell/api/failure';
import { loadWithOneRetry, type Sleep } from '@/shell/api/useApiQuery';
import { useSession } from '@/shell/session/session';
import { TALENTS_PATH } from '@/shell/routes';
import { FailureAlert } from '@/features/users/FailureAlert';
import { ServiceUnavailableBanner } from '@/states';
import type { Talent } from './model';

/**
 * Vietnamese keyboards write the same word composed or decomposed, with either tone placement
 * ("xóa" / "xoá"), and phones may capitalise the first letter. All of these are the same word.
 */
const sameWord = (value: string) =>
  value.normalize('NFC').trim().toLocaleLowerCase('vi').replaceAll('oá', 'óa');

export function DeleteTalent({ talent, sleep }: { talent: Talent; sleep?: Sleep }) {
  const { state } = useSession();
  const isAdmin = state.status === 'signedIn' && state.session.user.role === 'ADMIN';
  return isAdmin ? <DeleteSection talent={talent} sleep={sleep} /> : null;
}

function DeleteSection({ talent, sleep }: { talent: Talent; sleep?: Sleep }) {
  const t = useTranslations('talentDelete');
  const [open, setOpen] = useState(false);
  return (
    <div className="delete-talent">
      <button
        type="button"
        className="button-danger"
        data-testid="talent-delete"
        onClick={() => setOpen(true)}
      >
        {t('open')}
      </button>
      {open && <DeleteDialog talent={talent} sleep={sleep} onClose={() => setOpen(false)} />}
    </div>
  );
}

function DeleteDialog({
  talent,
  sleep,
  onClose,
}: {
  talent: Talent;
  sleep?: Sleep;
  onClose: () => void;
}) {
  const t = useTranslations('talentDelete');
  const terms = useTerms();
  const router = useRouter();
  const ref = useRef<HTMLDialogElement>(null);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [failure, setFailure] = useState<ApiFailure>();
  const matches = sameWord(typed) === sameWord(t('phrase'));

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
    if (!matches || busy) return;
    setBusy(true);
    setFailure(undefined);
    const outcome = await loadWithOneRetry(
      () =>
        apiClient().DELETE('/talents/{talentId}', {
          params: { path: { talentId: talent.id } },
        }),
      { sleep, onUnavailable: () => setUnavailable(true) },
    );
    setUnavailable(false);
    if (outcome.ok) {
      // Stays busy until the list replaces this page.
      router.replace(TALENTS_PATH);
      return;
    }
    setBusy(false);
    setFailure(outcome.failure);
  }

  return (
    <dialog
      ref={ref}
      className="dialog"
      data-testid="talent-delete-dialog"
      aria-labelledby="talent-delete-title"
      aria-describedby="talent-delete-warning"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
    >
      <form className="dialog-form" onSubmit={(e) => void submit(e)}>
        <h2 id="talent-delete-title">{t('title', { name: talent.fullName })}</h2>
        <p id="talent-delete-warning">{t('warning', terms)}</p>
        <label htmlFor="talent-delete-input">
          {t('typeToConfirm')}{' '}
          <strong className="delete-phrase" data-testid="talent-delete-phrase">
            {t('phrase')}
          </strong>
        </label>
        <input
          id="talent-delete-input"
          data-testid="talent-delete-input"
          type="text"
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          autoFocus
          readOnly={busy}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
        />
        {unavailable && <ServiceUnavailableBanner />}
        {failure && <FailureAlert failure={failure} />}
        <div className="dialog-actions">
          <button
            type="button"
            data-testid="talent-delete-cancel"
            disabled={busy}
            onClick={onClose}
          >
            {t('cancel')}
          </button>
          <button
            type="submit"
            className="button-danger"
            data-testid="talent-delete-confirm"
            disabled={!matches || busy}
          >
            {busy ? t('deleting') : t('confirm')}
          </button>
        </div>
      </form>
    </dialog>
  );
}
