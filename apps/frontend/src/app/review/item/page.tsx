import { Suspense } from 'react';
import { ReviewItemRoute } from '@/features/parse-items/ParseItemViews';
import { Loading } from '@/states';

export const metadata = { title: 'Duyệt bản nháp · TA Talent Hub' };

// `?id=` is read on the client (static export, ADR-0003): useSearchParams needs a Suspense boundary.
export default function ReviewItemPage() {
  return (
    <Suspense fallback={<Loading />}>
      <ReviewItemRoute />
    </Suspense>
  );
}
