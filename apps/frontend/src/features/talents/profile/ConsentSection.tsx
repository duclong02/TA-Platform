'use client';
// FE-011 AC6 / BR-012 / BE-010 AC4: the talent's consent records and the withdrawal form (date +
// note). Saving sends `updateTalent {version, consentWithdrawal}`; the talent then shows the
// "consent withdrawn" banner. Nothing is deleted (deletion stays an Admin decision, BE-014).
import { useEffect, useRef, useState } from 'react';
import type { components } from '@tahub/contracts';
import { useFormatter, useTranslations } from '@/i18n';
import { TextArea, TextField } from './Fields';
import { todayInVietnam } from './TalentForm';

type Talent = components['schemas']['Talent'];
type Withdrawal = components['schemas']['ConsentWithdrawalInput'];

/** YYYY-MM-DD shown as a date (no time zone shift). */
export function useDateLabel() {
  const format = useFormatter();
  return (iso: string | null | undefined) =>
    iso
      ? format.dateTime(new Date(`${iso}T00:00:00Z`), { dateStyle: 'medium', timeZone: 'UTC' })
      : '—';
}

export function withdrawal(talent: Talent) {
  return [...talent.consents].reverse().find((c) => c.withdrawnDate) ?? null;
}

export function ConsentWithdrawnBanner({ talent }: { talent: Talent }) {
  const t = useTranslations('talentProfile');
  const date = useDateLabel();
  if (talent.consentStatus !== 'withdrawn') return null;
  const w = withdrawal(talent);
  return (
    <div role="status" className="banner banner-withdrawn" data-testid="consent-withdrawn-banner">
      <strong>{t('consentWithdrawnBanner')}</strong>
      {w && <span> {t('withdrawnOn', { date: date(w.withdrawnDate) })}</span>}
    </div>
  );
}

export function ConsentSection({
  talent,
  busy,
  onWithdraw,
}: {
  talent: Talent;
  busy: boolean;
  onWithdraw: (w: Withdrawal) => Promise<boolean>;
}) {
  const t = useTranslations('talentProfile');
  const date = useDateLabel();
  const [open, setOpen] = useState(false);
  const [withdrawnDate, setWithdrawnDate] = useState(todayInVietnam());
  const [note, setNote] = useState('');
  // The form takes the place of its button (and the button goes for good after a withdrawal), so
  // the focus is moved along: the date field, the button again, or the group's heading.
  const section = useRef<HTMLElement>(null);
  const moveTo = useRef<string | null>(null);
  useEffect(() => {
    if (!moveTo.current) return;
    const target = section.current?.querySelector<HTMLElement>(moveTo.current);
    if (!target) return;
    moveTo.current = null;
    target.focus();
  });
  function show(next: boolean) {
    moveTo.current = next
      ? '[data-testid="consent-withdrawn-date"]'
      : '[data-testid="consent-withdraw"]';
    setOpen(next);
  }

  // Not a <form>: this group sits inside the profile's form (forms cannot nest).
  async function submit() {
    if (!withdrawnDate) return;
    // The whole profile form is locked while it saves, which would drop the focus.
    section.current?.querySelector('h2')?.focus();
    const ok = await onWithdraw({ withdrawnDate, note: note.trim() || null });
    if (ok) {
      moveTo.current = 'h2';
      setOpen(false);
      setNote('');
    }
  }

  return (
    <section
      ref={section}
      aria-labelledby="consent-title"
      className="profile-group"
      data-testid="section-consent"
    >
      <h2 id="consent-title" tabIndex={-1}>
        {t('consent')}
      </h2>
      <p>
        {t('consentStatusLabel')}{' '}
        <strong data-testid="consent-status" data-consent-status={talent.consentStatus}>
          {t(`consentStatuses.${talent.consentStatus}`)}
        </strong>
      </p>
      {talent.consents.length > 0 && (
        <ul className="consent-list">
          {talent.consents.map((c) => (
            <li key={c.id}>
              {t('consentRecord', {
                source: t(`consentSources.${c.source}`),
                date: date(c.grantedDate),
              })}
              {c.withdrawnDate && <> · {t('withdrawnOn', { date: date(c.withdrawnDate) })}</>}
              {c.evidenceNote && <> · {c.evidenceNote}</>}
            </li>
          ))}
        </ul>
      )}
      {talent.consentStatus !== 'withdrawn' &&
        (open ? (
          <div
            role="group"
            aria-label={t('withdrawConsent')}
            className="withdrawal-form"
            data-testid="consent-withdrawal-form"
          >
            <TextField
              label={t('withdrawnDate')}
              testId="consent-withdrawn-date"
              type="date"
              required
              value={withdrawnDate}
              onChange={setWithdrawnDate}
            />
            <TextArea
              label={t('withdrawalNote')}
              testId="consent-withdrawn-note"
              value={note}
              maxLength={1000}
              rows={2}
              onChange={setNote}
            />
            <div className="form-actions">
              <button type="button" onClick={() => show(false)} disabled={busy}>
                {t('cancel')}
              </button>
              <button
                type="button"
                className="button-primary"
                data-testid="consent-withdraw-submit"
                disabled={busy || !withdrawnDate}
                onClick={() => void submit()}
              >
                {t('recordWithdrawal')}
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            data-testid="consent-withdraw"
            disabled={busy}
            onClick={() => show(true)}
          >
            {t('withdrawConsent')}
          </button>
        ))}
    </section>
  );
}
