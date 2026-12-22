import { Suspense } from 'react';
import { FailedItemRoute } from '@/features/parse-items/ParseItemViews';
import { Loading } from '@/states';

export const metadata = { title: 'Nhập tay CV lỗi · TA Talent Hub' };

// `?id=` is read on the client (static export, ADR-0003): useSearchParams needs a Suspense boundary.
export default function FailedItemPage() {
  return (
    <Suspense fallback={<Loading />}>
      <FailedItemRoute />
    </Suspense>
  );
}
