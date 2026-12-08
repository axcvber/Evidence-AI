import { z } from 'zod';
import { tenantJobPayloadSchema } from './tenancy.js';

/** BullMQ queue for document ingestion (parse, chunk, embed). */
export const INGESTION_QUEUE = 'ingestion';
/** Ingestion jobs that failed for good, kept for inspection and requeueing; nothing consumes it. */
export const INGESTION_DEAD_LETTER_QUEUE = 'ingestion-dead-letter';
/** Scheduled housekeeping in the worker (re-queueing stuck versions and sharing changes). */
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

/** BullMQ queue that copies a document's changed sharing onto its chunks. */
export const DOCUMENT_ACL_QUEUE = 'document-acl';

export const REINDEX_ACL_JOB = 'reindex-acl';

/**
 * Copy a document's sharing (`document_acl`) onto all its chunks and make it searchable again.
 * Idempotent: it always reads the latest sharing, so a duplicate job does no harm. These jobs
 * get no fixed id, because BullMQ would drop a second change's job while the first one runs.
 */
export const reindexAclJobSchema = tenantJobPayloadSchema.extend({
  documentId: z.uuid(),
});

export type ReindexAclJob = z.output<typeof reindexAclJobSchema>;

/** The document stays hidden from search until its job succeeds, so retries come quickly. */
export const REINDEX_ACL_JOB_OPTIONS = {
  attempts: 5,
  // 2 s, 4 s, 8 s, 16 s between attempts; after that the worker's sweep tries again.
  backoff: { type: 'exponential', delay: 2_000 },
  removeOnComplete: { age: 24 * 60 * 60, count: 1_000 },
  removeOnFail: { age: 7 * 24 * 60 * 60 },
} as const;

/** BullMQ queue of eval runs (packages/evals runEval, run by the worker). */
export const EVAL_RUNS_QUEUE = 'eval-runs';

export const RUN_EVAL_JOB = 'run-eval';

/** Run one eval run (job id = run id). Resumable: cases with a result are skipped. */
export const runEvalJobSchema = tenantJobPayloadSchema.extend({
  runId: z.uuid(),
});

export type RunEvalJob = z.output<typeof runEvalJobSchema>;

/**
 * A retry continues where the run stopped (finished cases are kept), so one more attempt is
 * enough for a crashed worker; a run that fails for good is marked failed with its results.
 */
export const RUN_EVAL_JOB_OPTIONS = {
  attempts: 2,
  backoff: { type: 'fixed', delay: 30_000 },
  removeOnComplete: { age: 7 * 24 * 60 * 60 },
  removeOnFail: { age: 30 * 24 * 60 * 60 },
} as const;
