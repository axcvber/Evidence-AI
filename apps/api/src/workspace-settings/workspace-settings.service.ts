import type { ModelRegistry } from '@evidence/ai';
import { tenants } from '@evidence/db';
import {
  chatModel,
  ChatModelId,
  DEFAULT_CHAT_MODEL,
  WorkspaceSettings,
  WorkspaceSettingsResponse,
  workspaceSettingsSchema,
} from '@evidence/shared';
import { Inject, Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { TenantDb } from '../tenancy/tenant-db.js';
import { ModelNotAvailableError } from './workspace-settings.errors.js';

/** Injection token for the chat model registry (packages/ai), shared with the chat module. */
export const MODEL_REGISTRY = Symbol('MODEL_REGISTRY');

/**
 * The workspace's AI settings, kept in `tenants.settings` (JSONB) and read through the request's
 * tenant transaction (RLS: the caller's own workspace only).
 */
@Injectable()
export class WorkspaceSettingsService {
  constructor(
    private readonly tenantDb: TenantDb,
    @Inject(MODEL_REGISTRY) private readonly registry: ModelRegistry,
  ) {}

  async get(tenantId: string): Promise<WorkspaceSettingsResponse> {
    return {
      chatModel: this.effective(await this.saved(tenantId)),
      availableModels: this.registry.available().map((id) => {
        const { provider, label, description, inputUsdPerMillion, outputUsdPerMillion } =
          chatModel(id);
        return { id, provider, label, description, inputUsdPerMillion, outputUsdPerMillion };
      }),
    };
  }

  /** The model that answers for this workspace: its choice, or the default when unavailable. */
  async chatModel(tenantId: string): Promise<ChatModelId> {
    return this.effective(await this.saved(tenantId));
  }

  async setChatModel(tenantId: string, model: ChatModelId): Promise<WorkspaceSettingsResponse> {
    if (!this.registry.isAvailable(model)) throw new ModelNotAvailableError();
    await this.tenantDb.tx
      .update(tenants)
      .set({
        settings: sql`${tenants.settings} || ${JSON.stringify({ chatModel: model })}::jsonb`,
        updatedAt: new Date(),
      })
      .where(eq(tenants.id, tenantId));
    return this.get(tenantId);
  }

  private async saved(tenantId: string): Promise<WorkspaceSettings> {
    const [row] = await this.tenantDb.tx
      .select({ settings: tenants.settings })
      .from(tenants)
      .where(eq(tenants.id, tenantId));
    return workspaceSettingsSchema.parse(row?.settings ?? {});
  }

  /** The saved model if its provider is configured, else the default (or the first available). */
  private effective(settings: WorkspaceSettings): ChatModelId {
    if (settings.chatModel && this.registry.isAvailable(settings.chatModel)) {
      return settings.chatModel;
    }
    return this.registry.isAvailable(DEFAULT_CHAT_MODEL)
      ? DEFAULT_CHAT_MODEL
      : (this.registry.available()[0] ?? DEFAULT_CHAT_MODEL);
  }
}
