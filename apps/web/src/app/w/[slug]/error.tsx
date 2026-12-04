'use client';

import { ErrorFallback } from '@/components/error-fallback';

/** Errors in a workspace page: shown inside the workspace shell, so the sidebar stays usable. */
export default function WorkspaceError({ error, retry }: { error: unknown; retry: () => void }) {
  return <ErrorFallback error={error} retry={retry} />;
}
