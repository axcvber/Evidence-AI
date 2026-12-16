import { ROUTES } from '@evidence/shared';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Logo } from '@/components/logo';

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-6 bg-muted/40 p-6">
      <Link href={ROUTES.HOME} aria-label="Evidence AI, home">
        <Logo />
      </Link>
      {children}
    </main>
  );
}
