'use client';

import type { ChatModelId } from '@evidence/shared';
import { chatProviderLabels, workspaceSettingsEndpoints } from '@evidence/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ApiErrorAlert } from '@/components/api-error-alert';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { useCan, useWorkspace } from '@/features/workspace/context/workspace-context';
import { browserApi } from '@/lib/api/browser-api';
import { workspaceKeys } from '../api/keys';

const usd = (value: number) => `$${value.toFixed(2)}`;

function useSettings() {
  const key = workspaceKeys(useWorkspace().workspace.id).settings;
  const queryClient = useQueryClient();
  const settings = useQuery({
    queryKey: key,
    queryFn: () => browserApi(workspaceSettingsEndpoints.get, {}),
  });
  const update = useMutation({
    mutationFn: (chatModel: ChatModelId) =>
      browserApi(workspaceSettingsEndpoints.update, { body: { chatModel } }),
    onSuccess: (data) => queryClient.setQueryData(key, data),
  });
  return { settings, update };
}

/** Which model answers questions here; admins and owners choose it. */
export function AiModelCard() {
  const { settings, update } = useSettings();
  const canChange = useCan('workspace.model');
  const data = settings.data;
  const current = data?.availableModels.find((model) => model.id === data.chatModel);

  return (
    <Card>
      <CardHeader>
        <CardTitle>AI model</CardTitle>
        <CardDescription>
          The model that writes answers. If its provider has an outage, answers come from another
          configured model. Prices are per million tokens (input / output).
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        {settings.error && <ApiErrorAlert error={settings.error} />}
        {!data ? (
          settings.isPending && <Skeleton className="h-9 w-80" />
        ) : canChange ? (
          <Select
            value={data.chatModel}
            disabled={update.isPending}
            onValueChange={(value) =>
              update.mutate(value as ChatModelId, {
                onSuccess: (next) => {
                  const chosen = next.availableModels.find((m) => m.id === next.chatModel);
                  toast.success(`Answers now use ${chosen?.label ?? next.chatModel}`);
                },
                onError: (error) => toast.error(error.message),
              })
            }
          >
            <SelectTrigger className="w-96" aria-label="AI model">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {data.availableModels.map((model) => (
                <SelectItem key={model.id} value={model.id}>
                  {chatProviderLabels[model.provider]} · {model.label} ·{' '}
                  {usd(model.inputUsdPerMillion)} / {usd(model.outputUsdPerMillion)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <p className="text-sm" aria-label="AI model">
            {current
              ? `${chatProviderLabels[current.provider]} · ${current.label}`
              : data.chatModel}
          </p>
        )}
        {current && <p className="text-xs text-muted-foreground">{current.description}</p>}
      </CardContent>
    </Card>
  );
}
