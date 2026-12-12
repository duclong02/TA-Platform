import type { ReactNode } from 'react';
import { AppShell } from '@/shell/AppShell';
import './globals.css';

export const metadata = { title: 'TA Talent Hub' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="vi">
      <body>
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
