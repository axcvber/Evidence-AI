import { DynamicModule, Module } from '@nestjs/common';
import { ChatController } from './chat.controller.js';
import { CHAT_OPTIONS, ChatOptions, ChatService } from './chat.service.js';
import { ConversationsController } from './conversations.controller.js';
import { ConversationsService } from './conversations.service.js';

@Module({})
export class ChatModule {
  static forRoot(options: ChatOptions): DynamicModule {
    return {
      module: ChatModule,
      controllers: [ChatController, ConversationsController],
      providers: [{ provide: CHAT_OPTIONS, useValue: options }, ChatService, ConversationsService],
    };
  }
}
