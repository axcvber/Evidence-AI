'use client';

import { ROUTES } from '@evidence/shared';
import { RotateCcw, TriangleAlert } from 'lucide-react';
import Link from 'next/link';
import { useEffect } from 'react';
import { Button } from '@/components/ui/button';

/**
 * What an error boundary shows instead of a page that failed to render, most often because the
 * API couldn't be reached (restarting, or not running). It never reloads by itself: the user
 * retries, so an outage can't turn into a reload loop. In production the message of a server
 * error is hidden by Next.js, so the text stays general; the digest matches the server log.
 */
export function ErrorFallback({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  const digest =
    error instanceof Error && 'digest' in error && typeof error.digest === 'string'
      ? error.digest
      : null;

  return (
    <main className="mx-auto flex max-w-md flex-col items-start gap-4 p-8" role="alert">
      <TriangleAlert className="size-6 text-muted-foreground" aria-hidden />
      <div className="space-y-2">
        <h1 className="text-lg font-semibold">This page couldn&apos;t load</h1>
        <p className="text-sm text-muted-foreground">
          The server may be restarting or unreachable. Nothing you saved is lost; try again in a
          moment.
        </p>
        {digest && <p className="text-xs text-muted-foreground">Reference: {digest}</p>}
      </div>
      <div className="flex gap-2">
        <Button onClick={() => retry()}>
          <RotateCcw />
          Try again
        </Button>
        <Button variant="outline" asChild>
          <Link href={ROUTES.HOME}>Go to the home page</Link>
        </Button>
      </div>
    </main>
  );
}
