'use client';
// INT-001.4/.5/.5x, FE-002 AC2/AC3. Opening the link only shows a "Sign in" button: the link is used
// (`confirmSignInLink`) only when the button is pressed, so a mail scanner that opens the link
// cannot use it up. The token is taken out of the address bar and history as soon as the page reads
// it. An invalid, expired or used link shows an error with "send a new link" (back to INT-001.1).
import { AppLink } from '@/shell/AppLink';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useTranslations } from '@/i18n';
import { apiClient } from '@/shell/api/client';
import type { ApiFailure } from '@/shell/api/failure';
import { loadWithOneRetry, type Sleep } from '@/shell/api/useApiQuery';
import { SIGN_IN_PATH, takeReturnTo } from '@/shell/routes';
import { useSession, type Session } from '@/shell/session/session';
import { ErrorState, Loading, ServiceUnavailableBanner, useFailureMessage } from '@/states';
import { takeTokenFromLocation } from './token';

type Phase =
  | { kind: 'reading' }
  | { kind: 'ready'; token: string }
  | { kind: 'confirming'; token: string }
  | { kind: 'unavailable'; token: string }
  | { kind: 'failed'; token: string; failure: ApiFailure }
  | { kind: 'invalid'; failure?: ApiFailure }
  | { kind: 'done' };

/** 401 `LINK_INVALID` (and a 400 for a malformed token) mean the link cannot be used. */
const isLinkUnusable = (f: ApiFailure) =>
  f.kind === 'http' && (f.status === 401 || f.status === 400);

function InvalidLink({ failure }: { failure?: ApiFailure }) {
  const t = useTranslations('confirmSignIn');
  const apiMessage = useFailureMessage(failure);
  return (
    <section aria-labelledby="confirm-title" className="sign-in">
      <h1 id="confirm-title">{t('invalidTitle')}</h1>
      <div role="alert" className="state state-error" data-testid="link-invalid">
        <p>{failure?.kind === 'http' && failure.body ? apiMessage : t('invalid')}</p>
      </div>
      <p>
        <AppLink href={SIGN_IN_PATH} replace className="button-link" data-testid="request-new-link">
          {t('sendNewLink')}
        </AppLink>
      </p>
    </section>
  );
}

export function ConfirmSignInView({
  sleep,
  onSignedIn,
}: {
  sleep?: Sleep;
  /** After the session is created; defaults to the kept page (TC-129) or home, replacing history. */
  onSignedIn?: (session: Session) => void;
} = {}) {
  const t = useTranslations('confirmSignIn');
  const router = useRouter();
  const { signedIn } = useSession();
  const [phase, setPhase] = useState<Phase>({ kind: 'reading' });
  const read = useRef(false);

  useEffect(() => {
    // Once, even under React's development double effect: the second run would see no fragment.
    if (read.current) return;
    read.current = true;
    const { token } = takeTokenFromLocation();
    setPhase(token ? { kind: 'ready', token } : { kind: 'invalid' });
  }, []);

  async function confirm(token: string) {
    setPhase({ kind: 'confirming', token });
    const outcome = await loadWithOneRetry(
      () => apiClient().POST('/auth/sessions', { body: { token } }),
      { sleep, onUnavailable: () => setPhase({ kind: 'unavailable', token }) },
    );
    if (outcome.ok) {
      setPhase({ kind: 'done' });
      signedIn(outcome.data);
      if (onSignedIn) onSignedIn(outcome.data);
      else router.replace(takeReturnTo());
    } else if (isLinkUnusable(outcome.failure)) {
      setPhase({ kind: 'invalid', failure: outcome.failure });
    } else {
      setPhase({ kind: 'failed', token, failure: outcome.failure });
    }
  }

  if (phase.kind === 'reading' || phase.kind === 'done') return <Loading />;
  if (phase.kind === 'invalid') return <InvalidLink failure={phase.failure} />;

  const busy = phase.kind === 'confirming' || phase.kind === 'unavailable';
  return (
    <section aria-labelledby="confirm-title" className="sign-in">
      <h1 id="confirm-title">{t('title')}</h1>
      <p>{t('intro')}</p>
      <button
        type="button"
        className="button-primary"
        data-testid="confirm-sign-in"
        onClick={() => void confirm(phase.token)}
        disabled={busy}
      >
        {busy ? t('submitting') : t('submit')}
      </button>
      {phase.kind === 'unavailable' && <ServiceUnavailableBanner />}
      {phase.kind === 'failed' && <ErrorState failure={phase.failure} />}
    </section>
  );
}
