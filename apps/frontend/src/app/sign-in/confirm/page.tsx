import { ConfirmSignInView } from '@/features/sign-in/ConfirmSignInView';

// The token is in the fragment (#t=...), which never reaches the server; no referrer either way.
export const metadata = { title: 'Đăng nhập · TA Talent Hub', referrer: 'no-referrer' as const };

export default function ConfirmSignInPage() {
  return <ConfirmSignInView />;
}
