'use client';
// BR-002 / BE-003: Admin-only pages. A Recruiter sees the permission-denied state and the page makes
// no API call of its own; the backend enforces the role on every write as well.
import type { ReactNode } from 'react';
import { useSession } from '@/shell/session/session';
import { PermissionDenied } from '@/states';

export function AdminOnly({ children }: { children: ReactNode }) {
  const { state } = useSession();
  const isAdmin = state.status === 'signedIn' && state.session.user.role === 'ADMIN';
  return isAdmin ? <>{children}</> : <PermissionDenied />;
}
