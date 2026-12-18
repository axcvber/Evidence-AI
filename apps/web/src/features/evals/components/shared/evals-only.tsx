'use client';

import type { ReactNode } from 'react';
import { RoleRequired } from '@/components/api-error-alert';
import { useCan } from '@/features/workspace/context/workspace-context';

/** The eval pages are for admins and owners (`evals.run`); anyone else sees why not. */
export function EvalsOnly({ children }: { children: ReactNode }) {
  if (!useCan('evals.run')) return <RoleRequired capability="evals.run" />;
  return children;
}
