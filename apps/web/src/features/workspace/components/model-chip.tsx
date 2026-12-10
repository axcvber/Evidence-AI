'use client';

import { chatModels, workspaceSettingsEndpoints } from '@evidence/shared';
import { useQuery } from '@tanstack/react-query';
import { Bot } from 'lucide-react';
import Link from 'next/link';
import { ROUTES } from '@evidence/shared';
import { Badge } from '@/components/ui/badge';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useCan, useWorkspace } from '@/features/workspace/context/workspace-context';
import { browserApi } from '@/lib/api/browser-api';
import { workspaceKeys } from '../api/keys';

/** Which model answers questions here. Admins and owners get a link to change it. */
export function ModelChip() {
  const { workspace } = useWorkspace();
  const canChange = useCan('workspace.model');
  // The same key as the AI model setting, so a change shows here at once.
  const settings = useQuery({
    queryKey: workspaceKeys(workspace.id).settings,
    queryFn: () => browserApi(workspaceSettingsEndpoints.get, {}),
  });
  const id = settings.data?.chatModel;
  if (!id) return null;
  const label = chatModels.find((model) => model.id === id)?.label ?? id;
  const chip = (
    <>
      <Bot />
      {label}
    </>
  );
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {canChange ? (
          <Badge asChild variant="outline" className="h-7 px-2.5">
            <Link href={ROUTES.WORKSPACE(workspace.slug).SETTINGS.WORKSPACE}>{chip}</Link>
          </Badge>
        ) : (
          <Badge variant="outline" className="h-7 px-2.5" tabIndex={0}>
            {chip}
          </Badge>
        )}
      </TooltipTrigger>
      <TooltipContent>
        {canChange
          ? 'The model that answers questions. Change it in Workspace settings.'
          : 'The model that answers questions here.'}
      </TooltipContent>
    </Tooltip>
  );
}
