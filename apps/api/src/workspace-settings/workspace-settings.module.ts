import {
  createModelRegistry,
  ModelRegistry,
  providersFromKeys,
  RegistryProvider,
} from '@evidence/ai';
import type { ChatProvider } from '@evidence/shared';
import { DynamicModule, Global, Module } from '@nestjs/common';
import { WorkspaceSettingsController } from './workspace-settings.controller.js';
import { MODEL_REGISTRY, WorkspaceSettingsService } from './workspace-settings.service.js';

export interface WorkspaceSettingsModuleOptions {
  keys: { openaiApiKey?: string; googleApiKey?: string; xaiApiKey?: string };
  /** Replaces the real providers, e.g. with createFakeChatProviders() in tests. */
  providers?: Partial<Record<ChatProvider, RegistryProvider>> | undefined;
}

/** The chat model registry and the workspace's choice of model; global for the chat module. */
@Global()
@Module({})
export class WorkspaceSettingsModule {
  static forRoot(options: WorkspaceSettingsModuleOptions): DynamicModule {
    const registry: ModelRegistry = createModelRegistry(
      options.providers ?? providersFromKeys(options.keys),
    );
    return {
      module: WorkspaceSettingsModule,
      controllers: [WorkspaceSettingsController],
      providers: [{ provide: MODEL_REGISTRY, useValue: registry }, WorkspaceSettingsService],
      exports: [MODEL_REGISTRY, WorkspaceSettingsService],
    };
  }
}
