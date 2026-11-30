import { Module } from '@nestjs/common';
import { CollectionsController } from './collections.controller.js';
import { CollectionsService } from './collections.service.js';
import { DocumentQueriesService } from './document-queries.service.js';
import { DocumentsController } from './documents.controller.js';
import { DocumentsService } from './documents.service.js';

@Module({
  controllers: [DocumentsController, CollectionsController],
  providers: [DocumentsService, DocumentQueriesService, CollectionsService],
})
export class DocumentsModule {}
