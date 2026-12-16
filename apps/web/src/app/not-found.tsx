import { ROUTES } from '@evidence/shared';
import Link from 'next/link';
import { Button } from '@/components/ui/button';

export const metadata = { title: 'Page not found' };

/** Any URL with no page (and every `notFound()`), in place of Next's default dark page. */
export default function NotFound() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-6 p-6 text-center">
      <div className="space-y-3">
        <p className="text-5xl font-bold tracking-tight text-primary">404</p>
        <h1 className="text-3xl font-semibold tracking-tight">Page not found</h1>
        <p className="text-muted-foreground">This page doesn&apos;t exist or has moved.</p>
      </div>
      <Button asChild size={'lg'}>
        <Link href={ROUTES.HOME}>Back home</Link>
      </Button>
    </main>
  );
}
