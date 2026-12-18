import { ROUTES, withQuery } from '@evidence/shared';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { Logo } from '@/components/logo';
import { AccountNav } from '@/features/account/components/account-nav';
import { SessionHydrator } from '@/features/auth/components/session-hydrator';
import { getServerSession } from '@/lib/session';

export default async function AccountLayout({ children }: { children: ReactNode }) {
  const session = await getServerSession();
  if (!session) redirect(withQuery(ROUTES.LOGIN, { next: ROUTES.ACCOUNT.PROFILE }));
  const back = session.activeWorkspace
    ? {
        href: ROUTES.WORKSPACE(session.activeWorkspace.slug).ASK,
        label: `Back to ${session.activeWorkspace.name}`,
      }
    : { href: ROUTES.ONBOARDING, label: 'Create a workspace' };

  return (
    <div className="min-h-screen bg-muted/40">
      <SessionHydrator session={session} />
      <header className="flex h-14 items-center justify-between border-b bg-background px-4">
        <Link href={ROUTES.APP} aria-label="Evidence AI, home">
          <Logo />
        </Link>
        <Link href={back.href} className="text-sm text-muted-foreground hover:text-foreground">
          {back.label}
        </Link>
      </header>
      <div className="mx-auto grid w-full max-w-4xl gap-6 p-6 md:grid-cols-[180px_1fr]">
        <AccountNav />
        <main className="min-w-0 space-y-6">{children}</main>
      </div>
    </div>
  );
}
