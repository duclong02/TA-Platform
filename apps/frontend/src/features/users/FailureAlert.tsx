'use client';
import type { ReactNode } from 'react';
import type { ApiFailure } from '@/shell/api/failure';
import { useFailureMessage } from '@/states';

/** A failed action: the server's message in the user's language (e.g. `LAST_ADMIN`, BE-001 AC4). */
export function FailureAlert({ failure, action }: { failure: ApiFailure; action?: ReactNode }) {
  const message = useFailureMessage(failure);
  return (
    <div role="alert" className="state state-error action-error">
      <p>{message}</p>
      {action}
    </div>
  );
}
