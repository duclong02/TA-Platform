// In-app links without prefetch (T-075, NFR-007, P-06). Next would prefetch every menu item and
// every row link while the page's own data is still loading; on a mid-range phone that pushed the
// largest paint past 2.5 s, and the payloads of a static export are fetched quickly on press.
import Link from 'next/link';
import type { ComponentProps } from 'react';

export function AppLink(props: ComponentProps<typeof Link>) {
  return <Link prefetch={false} {...props} />;
}
