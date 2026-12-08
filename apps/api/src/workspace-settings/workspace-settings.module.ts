import { createModelRegistry, ModelRegistry, RegistryProvider } from '@evidence/ai';
import type { ChatProvider } from '@evidence/shared';
import { DynamicModule, Global, Module } from '@nestjs/common';
import { WorkspaceSettingsController } from './workspace-settings.controller.js';
import { MODEL_REGISTRY, WorkspaceSettingsService } from './workspace-settings.service.js';

export interface WorkspaceSettingsModuleOptions {
  /** From the env (`chatProvidersFromEnv`), or fakes such as createFakeChatProviders() in tests. */
  providers: Partial<Record<ChatProvider, RegistryProvider>>;
}

/** The chat model registry and the workspace's choice of model; global for the chat module. */
@Global()
@Module({})
export class WorkspaceSettingsModule {
  static forRoot(options: WorkspaceSettingsModuleOptions): DynamicModule {
    const registry: ModelRegistry = createModelRegistry(options.providers);
    return {
      module: WorkspaceSettingsModule,
      controllers: [WorkspaceSettingsController],
      providers: [{ provide: MODEL_REGISTRY, useValue: registry }, WorkspaceSettingsService],
      exports: [MODEL_REGISTRY, WorkspaceSettingsService],
    };
  }
}
