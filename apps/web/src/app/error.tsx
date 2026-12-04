'use client';

import { ErrorFallback } from '@/components/error-fallback';

/** Errors in any page or nested layout (the workspace and account layouts load the session). */
export default function Error({ error, retry }: { error: unknown; retry: () => void }) {
  return <ErrorFallback error={error} retry={retry} />;
}
