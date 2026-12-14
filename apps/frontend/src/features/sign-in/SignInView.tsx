'use client';
// INT-001.1/.2, FE-002 AC1: the user enters an email and asks for a sign-in link. The answer is
// always the same 202, so the page always shows the same message (whether or not the email is
// invited). The email is kept only in this form's state: never in the URL or browser storage.
import { useState, type FormEvent } from 'react';
import { useTranslations } from '@/i18n';
import { apiClient } from '@/shell/api/client';
import type { ApiFailure } from '@/shell/api/failure';
import { loadWithOneRetry, type Sleep } from '@/shell/api/useApiQuery';
import { ErrorState, ServiceUnavailableBanner } from '@/states';

type Phase =
  | { kind: 'idle' }
  | { kind: 'sending' }
  | { kind: 'unavailable' }
  | { kind: 'sent' }
  | { kind: 'error'; failure: ApiFailure };

export function SignInView({ sleep }: { sleep?: Sleep } = {}) {
  const t = useTranslations('signIn');
  const [email, setEmail] = useState('');
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const busy = phase.kind === 'sending' || phase.kind === 'unavailable';

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setPhase({ kind: 'sending' });
    const outcome = await loadWithOneRetry(
      () => apiClient().POST('/auth/sign-in-links', { body: { email: email.trim() } }),
      { sleep, onUnavailable: () => setPhase({ kind: 'unavailable' }) },
    );
    setPhase(outcome.ok ? { kind: 'sent' } : { kind: 'error', failure: outcome.failure });
  }

  return (
    <section aria-labelledby="sign-in-title" className="sign-in">
      <h1 id="sign-in-title">{t('title')}</h1>
      <p>{t('intro')}</p>
      <form className="sign-in-form" data-testid="sign-in-form" onSubmit={submit}>
        <label htmlFor="sign-in-email">{t('email')}</label>
        <input
          id="sign-in-email"
          name="email"
          type="email"
          inputMode="email"
          autoComplete="email"
          autoCapitalize="none"
          spellCheck={false}
          required
          maxLength={254}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <button type="submit" disabled={busy}>
          {busy ? t('sending') : t('submit')}
        </button>
      </form>
      <div aria-live="polite">
        {phase.kind === 'sent' && (
          <p role="status" className="notice" data-testid="sign-in-sent">
            {t('sent')}
          </p>
        )}
      </div>
      {phase.kind === 'unavailable' && <ServiceUnavailableBanner />}
      {phase.kind === 'error' && <ErrorState failure={phase.failure} />}
    </section>
  );
}
