'use client';

import { ROUTES } from '@evidence/shared';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { useWorkspace } from '@/features/workspace/context/workspace-context';

/** The link back to the Evals page, at the top of its sub-pages. */
export function BackToEvals() {
  const routes = ROUTES.WORKSPACE(useWorkspace().workspace.slug);
  return (
    <Button asChild variant="ghost" size="sm" className="-ml-2 w-fit">
      <Link href={routes.EVALS}>
        <ArrowLeft /> Evals
      </Link>
    </Button>
  );
}
