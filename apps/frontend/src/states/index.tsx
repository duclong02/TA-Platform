'use client';
// Shared screen states (frontend.md: every screen has loading, empty, error and permission-denied
// states) and the 503 banner of FE-020 AC7.
import type { ReactNode } from 'react';
import { useLocale, useTranslations } from '@/i18n';
import { isForbidden, type ApiFailure } from '@/shell/api/failure';
import type { QueryState } from '@/shell/api/useApiQuery';

export function Loading({ label }: { label?: string }) {
  const t = useTranslations('states');
  return (
    <div role="status" aria-live="polite" className="state state-loading">
      <span className="spinner" aria-hidden="true" />
      <span>{label ?? t('loading')}</span>
    </div>
  );
}

export function Empty({
  message,
  action,
  testId,
}: {
  message?: string;
  action?: ReactNode;
  testId?: string;
}) {
  const t = useTranslations('states');
  return (
    <div className="state state-empty" data-testid={testId}>
      <p>{message ?? t('empty')}</p>
      {action}
    </div>
  );
}

export function PermissionDenied() {
  const t = useTranslations('states');
  return (
    <section className="state state-denied" aria-labelledby="state-denied-title">
      <h2 id="state-denied-title">{t('permissionDeniedTitle')}</h2>
      <p>{t('permissionDenied')}</p>
    </section>
  );
}

/** FE-020 AC7 first stage: shown while the one automatic retry is pending. */
export function ServiceUnavailableBanner() {
  const t = useTranslations('states');
  return (
    <div role="alert" className="banner banner-unavailable">
      {t('unavailable')}
    </div>
  );
}

/** The error text for a failure, in the user's language (`message_vi` / `message_en`). */
export function useFailureMessage(failure: ApiFailure | undefined): string {
  const locale = useLocale();
  const t = useTranslations('states');
  if (!failure || failure.kind === 'network') return t('errorNetwork');
  if (failure.status === 503) return t('unavailable');
  if (failure.body) return locale === 'en' ? failure.body.message_en : failure.body.message_vi;
  return t('errorNetwork');
}

export function ErrorState({
  failure,
  onRetry,
  testId,
}: {
  failure?: ApiFailure;
  onRetry?: () => void;
  testId?: string;
}) {
  const t = useTranslations('states');
  const message = useFailureMessage(failure);
  return (
    <div role="alert" className="state state-error" data-testid={testId}>
      <h2>{t('errorTitle')}</h2>
      <p>{message}</p>
      {onRetry && (
        <button type="button" onClick={onRetry}>
          {t('retry')}
        </button>
      )}
    </div>
  );
}

/** Renders the right state for a query; `children` renders the data. */
export function QueryStateView<T>({
  state,
  onRetry,
  isEmpty,
  children,
}: {
  state: QueryState<T>;
  onRetry: () => void;
  isEmpty?: (data: T) => boolean;
  children: (data: T) => ReactNode;
}) {
  switch (state.status) {
    case 'loading':
      return <Loading />;
    case 'unavailable':
      return <ServiceUnavailableBanner />;
    case 'error':
      return isForbidden(state.failure) ? (
        <PermissionDenied />
      ) : (
        <ErrorState failure={state.failure} onRetry={onRetry} />
      );
    case 'success':
      return isEmpty?.(state.data) ? <Empty /> : <>{children(state.data)}</>;
  }
}
