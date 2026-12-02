import { z } from 'zod';
import { chatModelIdSchema, chatProviders } from '../models.js';
import { defineEndpoint } from './define.js';

export const availableChatModelSchema = z.object({
  id: chatModelIdSchema,
  provider: z.enum(chatProviders),
  label: z.string(),
  description: z.string(),
  inputUsdPerMillion: z.number(),
  outputUsdPerMillion: z.number(),
});

export const workspaceSettingsResponseSchema = z.object({
  /** The model that answers questions: the chosen one, or the default if it isn't available. */
  chatModel: chatModelIdSchema,
  /** Models whose provider is configured on this server, in catalogue order. */
  availableModels: z.array(availableChatModelSchema),
});

export type WorkspaceSettingsResponse = z.output<typeof workspaceSettingsResponseSchema>;

export const workspaceSettingsEndpoints = {
  get: defineEndpoint({
    method: 'GET',
    path: '/workspace/settings',
    summary: "The active workspace's AI settings and the models it can use",
    response: workspaceSettingsResponseSchema,
  }),
  update: defineEndpoint({
    method: 'PATCH',
    path: '/workspace/settings',
    summary: "Change the active workspace's chat model (admins and owners)",
    body: z.object({ chatModel: chatModelIdSchema }),
    response: workspaceSettingsResponseSchema,
  }),
};
