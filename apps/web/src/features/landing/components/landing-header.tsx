import { ROUTES } from '@evidence/shared';
import Link from 'next/link';
import { Logo } from '@/components/logo';
import { Button } from '@/components/ui/button';

/** The wordmark, and the way in: "Open the app" with a session cookie, else "Sign in". */
export function LandingHeader({
  signedIn,
  demoHref,
}: {
  signedIn: boolean;
  demoHref: string | null;
}) {
  return (
    <header className="sticky top-0 z-40 border-b bg-background/85 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-6">
        <Link href={ROUTES.HOME} aria-label="Evidence AI, home">
          <Logo />
        </Link>
        <nav className="flex items-center gap-2">
          <Button asChild variant="outline" size={'lg'}>
            <Link href={signedIn ? ROUTES.APP : ROUTES.LOGIN}>
              {signedIn ? 'Open the app' : 'Sign in'}
            </Link>
          </Button>
          {demoHref && (
            <Button asChild className="hidden sm:inline-flex" size={'lg'}>
              <a href={demoHref}>Request a demo</a>
            </Button>
          )}
        </nav>
      </div>
    </header>
  );
}
