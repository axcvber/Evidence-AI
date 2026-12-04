'use client';

import { ErrorFallback } from '@/components/error-fallback';
import './globals.css';

/** Errors in the root layout itself. It replaces the root layout, so it has its own document. */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-background text-foreground antialiased">
        <title>Something went wrong · Evidence AI</title>
        <ErrorFallback error={error} retry={retry} />
      </body>
    </html>
  );
}
