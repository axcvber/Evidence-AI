import { z } from 'zod';
import { tenantJobPayloadSchema } from './tenancy.js';

/** BullMQ queue for document ingestion (parse, chunk, embed). */
export const INGESTION_QUEUE = 'ingestion';

export const INGEST_DOCUMENT_JOB = 'ingest-document';

/** Ingest one uploaded version of a document. The job id is the version id. */
export const ingestDocumentJobSchema = tenantJobPayloadSchema.extend({
  documentId: z.uuid(),
  versionId: z.uuid(),
});

export type IngestDocumentJob = z.output<typeof ingestDocumentJobSchema>;
