import { Suspense } from 'react';
import { TalentProfileRoute } from '@/features/talents/profile/TalentProfileView';
import { Loading } from '@/states';

export const metadata = { title: 'Ứng viên · TA Talent Hub' };

// `?id=` is read on the client (static export, ADR-0003): useSearchParams needs a Suspense boundary.
export default function TalentViewPage() {
  return (
    <Suspense fallback={<Loading />}>
      <TalentProfileRoute />
    </Suspense>
  );
}
