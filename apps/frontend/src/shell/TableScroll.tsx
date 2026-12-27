// A table wider than a phone scrolls inside this box, never the page (T-075, P-07). The box takes
// the focus and has a name, so it can be scrolled by keyboard and is announced.
import type { ReactNode } from 'react';

export function TableScroll({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="table-scroll" role="region" aria-label={label} tabIndex={0}>
      {children}
    </div>
  );
}
