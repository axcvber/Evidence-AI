'use client';

import type { ReactNode } from 'react';
import { Separator } from '@/components/ui/separator';
import { SidebarTrigger } from '@/components/ui/sidebar';
import { AllowanceMeter } from '@/features/usage/components/allowance-meter';
import { ModelChip } from '../../workspace/components/model-chip';

/**
 * The workspace's top bar: sidebar toggle and breadcrumbs (the `@breadcrumbs` slot, rendered on
 * the server); the allowance and the AI model.
 */
export function WorkspaceHeader({ breadcrumbs }: { breadcrumbs: ReactNode }) {
  return (
    <header
      data-workspace-header
      className="sticky top-0 z-20 flex h-12 items-center gap-2 border-b bg-background px-4"
    >
      <SidebarTrigger />
      <Separator orientation="vertical" className="data-vertical:h-4 data-vertical:self-center" />
      {breadcrumbs}
      <div className="ml-auto flex items-center gap-2">
        <AllowanceMeter />
        <div className="hidden md:block">
          <ModelChip />
        </div>
      </div>
    </header>
  );
}
