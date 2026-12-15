'use client';

import { ROUTES } from '@evidence/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Skeleton } from '@/components/ui/skeleton';
import { authClient } from '@/lib/auth-client';

/**
 * The URL names a workspace that isn't the session's active one. Ask the API to switch:
 * it only succeeds for workspaces the user belongs to, so this never grants anything.
 */
export function ActivateWorkspace({ slug }: { slug: string }) {
  const router = useRouter();
  const [failed, setFailed] = useState<'not-member' | 'server' | null>(null);

  useEffect(() => {
    void authClient.organization
      .setActive({ organizationSlug: slug })
      .then(({ error }) => {
        // 4xx: not a member (or no such workspace). Anything else: the server is the problem.
        if (error) setFailed(error.status >= 400 && error.status < 500 ? 'not-member' : 'server');
        else router.refresh();
      })
      .catch(() => setFailed('server'));
  }, [slug, router]);

  if (failed === 'server') {
    return (
      <main className="mx-auto max-w-md p-8">
        <Alert variant={'destructive'}>
          <AlertTitle>Can&apos;t reach the server</AlertTitle>
          <AlertDescription>
            It may be restarting. Reload the page in a moment, or{' '}
            <Link href={ROUTES.HOME}>go to your workspaces</Link>.
          </AlertDescription>
        </Alert>
      </main>
    );
  }
  if (failed === 'not-member') {
    return (
      <main className="mx-auto max-w-md p-8">
        <Alert variant={'destructive'}>
          <AlertTitle>Workspace not available</AlertTitle>
          <AlertDescription>
            It doesn&apos;t exist or you aren&apos;t a member.{' '}
            <Link href={ROUTES.HOME}>Go to your workspaces</Link>.
          </AlertDescription>
        </Alert>
      </main>
    );
  }
  return (
    <main className="mx-auto max-w-md space-y-3 p-8">
      <Skeleton className="h-6 w-1/2" />
      <Skeleton className="h-4 w-full" />
    </main>
  );
}
