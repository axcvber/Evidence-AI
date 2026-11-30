import { z } from 'zod';
import { tenantJobPayloadSchema } from './tenancy.js';

/** BullMQ queue for document ingestion (parse, chunk, embed). */
export const INGESTION_QUEUE = 'ingestion';
/** Ingestion jobs that failed for good, kept for inspection and requeueing; nothing consumes it. */
export const INGESTION_DEAD_LETTER_QUEUE = 'ingestion-dead-letter';
/** Scheduled housekeeping in the worker (e.g. re-queueing stuck versions). */
export const MAINTENANCE_QUEUE = 'maintenance';

export const INGEST_DOCUMENT_JOB = 'ingest-document';

/** Ingest one uploaded version of a document. The job id is the version id. */
export const ingestDocumentJobSchema = tenantJobPayloadSchema.extend({
  documentId: z.uuid(),
  versionId: z.uuid(),
});

export type IngestDocumentJob = z.output<typeof ingestDocumentJobSchema>;

/**
 * Options for every ingestion job (the API's enqueue and the worker's sweep use the same).
 * Plain data, so this package doesn't depend on BullMQ.
 */
export const INGEST_JOB_OPTIONS = {
  attempts: 5,
  // 10 s, 20 s, 40 s, 80 s between attempts.
  backoff: { type: 'exponential', delay: 10_000 },
  // Frees job ids (= version ids) so a version can be queued again later, e.g. on retry.
  removeOnComplete: { age: 24 * 60 * 60, count: 1_000 },
  // The dead-letter queue keeps the lasting record of failures.
  removeOnFail: { age: 7 * 24 * 60 * 60 },
} as const;
