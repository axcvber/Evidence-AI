import { ROUTES } from '@evidence/shared';
import Link from 'next/link';
import { Logo } from '@/components/logo';

export function LandingFooter() {
  return (
    <footer className="border-t">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6 py-5 text-sm text-muted-foreground">
        <Logo />
        <Link href={ROUTES.SITE_ACCESS} className="hover:text-foreground">
          Have an access code?
        </Link>
      </div>
    </footer>
  );
}
