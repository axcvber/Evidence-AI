import { z } from 'zod';
import { MAX_UPLOAD_BYTES, sha256HexSchema } from '../documents.js';
import { cursorPageSchema, cursorQuerySchema } from './common.js';
import { defineEndpoint } from './define.js';

// Uploads go straight from the browser to S3 in three steps: ask for an upload URL, PUT the
// file to it, then create the document from the uploaded file. The document starts `queued`
// and the worker takes it from there.

/** Ingestion progress of a document's latest version. Also the database enum. */
export const documentStatuses = ['queued', 'parsing', 'embedding', 'ready', 'failed'] as const;
export const documentStatusSchema = z.enum(documentStatuses);
export type DocumentStatus = z.output<typeof documentStatusSchema>;

const fileName = z.string().trim().min(1).max(255);
const collectionName = z.string().trim().min(1, 'Enter a name').max(80);

export const collectionSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  description: z.string().nullable(),
  createdAt: z.iso.datetime(),
});

export type Collection = z.output<typeof collectionSchema>;

/** The statuses of a document still being indexed; the UI polls while any is shown. */
export const inProgressStatuses: readonly DocumentStatus[] = ['queued', 'parsing', 'embedding'];

/** Where the worker is with a version, while it is being indexed. */
export const ingestProgressSchema = z.object({
  stage: z.enum(['parsing', 'chunking', 'embedding', 'writing']),
  percent: z.number().int().min(0).max(100),
});

export type IngestProgressInfo = z.output<typeof ingestProgressSchema>;

/** A document with its latest version's file and indexing status. */
export const documentSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  collectionId: z.uuid(),
  status: documentStatusSchema,
  /** Why the latest version failed, safe to show; null otherwise. */
  error: z.string().nullable(),
  /** Only while the latest version is being indexed. */
  progress: ingestProgressSchema.nullable(),
  fileName: z.string(),
  sizeBytes: z.number().int().min(0),
  /** The latest version's number. */
  version: z.number().int().min(1),
  /** The number of the version search uses; null until one is ready. */
  currentVersion: z.number().int().min(1).nullable(),
  /** A sharing change is being copied onto the chunks; hidden from search until it is. */
  aclPending: z.boolean(),
  createdAt: z.iso.datetime(),
});

export type DocumentSummary = z.output<typeof documentSchema>;

/** At most this many groups and this many people per document. */
export const MAX_SHARING_ENTRIES = 50;

/**
 * Who can see a document: everyone in the workspace, or only the chosen groups and people
 * (at least one). Whoever sets it must be able to see the document afterwards.
 */
export const documentSharingSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('workspace') }),
  z
    .object({
      type: z.literal('restricted'),
      groupIds: z.array(z.uuid()).max(MAX_SHARING_ENTRIES).default([]),
      userIds: z.array(z.uuid()).max(MAX_SHARING_ENTRIES).default([]),
    })
    .refine((sharing) => sharing.groupIds.length + sharing.userIds.length > 0, {
      message: 'Choose at least one group or person',
      path: ['groupIds'],
    }),
]);

export type DocumentSharing = z.output<typeof documentSharingSchema>;

export const documentVersionSchema = z.object({
  id: z.uuid(),
  version: z.number().int().min(1),
  fileName: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number().int().min(0),
  status: documentStatusSchema,
  error: z.string().nullable(),
  uploadedBy: z.string().nullable(),
  createdAt: z.iso.datetime(),
  indexedAt: z.iso.datetime().nullable(),
});

export type DocumentVersion = z.output<typeof documentVersionSchema>;

export const documentDetailSchema = documentSchema.extend({
  collectionName: z.string(),
  /** Who can see it, with group and people names for display. */
  sharing: z.discriminatedUnion('type', [
    z.object({ type: z.literal('workspace') }),
    z.object({
      type: z.literal('restricted'),
      groups: z.array(z.object({ id: z.uuid(), name: z.string() })),
      users: z.array(z.object({ id: z.uuid(), name: z.string() })),
    }),
  ]),
  /** The version search uses; null until one is ready. */
  currentVersionId: z.uuid().nullable(),
  /** Newest first. */
  versions: z.array(documentVersionSchema),
});

export type DocumentDetail = z.output<typeof documentDetailSchema>;

export const documentChunkSchema = z.object({
  id: z.uuid(),
  index: z.number().int().min(0),
  text: z.string(),
  headingPath: z.array(z.string()),
  pageStart: z.number().int().nullable(),
  pageEnd: z.number().int().nullable(),
  tokenCount: z.number().int(),
});

export type DocumentChunk = z.output<typeof documentChunkSchema>;

const documentParams = z.object({ documentId: z.uuid() });
const collectionParams = z.object({ collectionId: z.uuid() });

export const uploadTicketSchema = z.object({
  uploadId: z.uuid(),
  /** Presigned URL: PUT the file here with exactly `headers`. */
  url: z.url(),
  headers: z.record(z.string(), z.string()),
  expiresAt: z.iso.datetime(),
});

export type UploadTicket = z.output<typeof uploadTicketSchema>;

export const documentEndpoints = {
  list: defineEndpoint({
    method: 'GET',
    path: '/documents',
    summary: 'List the documents you can read in the active workspace, newest first',
    query: cursorQuerySchema.extend({
      collectionId: z.uuid().optional(),
      status: documentStatusSchema.optional(),
    }),
    response: cursorPageSchema(documentSchema),
  }),
  get: defineEndpoint({
    method: 'GET',
    path: '/documents/:documentId',
    summary: 'Get a document with its versions and sharing',
    params: documentParams,
    response: documentDetailSchema,
  }),
  listChunks: defineEndpoint({
    method: 'GET',
    path: '/documents/:documentId/chunks',
    summary: "List the chunks of a document's current version (or of `versionId`), in order",
    params: documentParams,
    query: cursorQuerySchema.extend({
      /** Any version of the document, e.g. an older one kept for audit. Default: the current. */
      versionId: z.uuid().optional(),
      /** Start at this passage (0-based index), e.g. one a search result points to. */
      fromIndex: z.coerce.number().int().min(0).optional(),
    }),
    response: cursorPageSchema(documentChunkSchema),
  }),
  retry: defineEndpoint({
    method: 'POST',
    path: '/documents/:documentId/retry',
    summary: "Index a document's failed latest version again",
    params: documentParams,
    response: documentSchema,
  }),
  updateSharing: defineEndpoint({
    method: 'PUT',
    path: '/documents/:documentId/sharing',
    summary:
      'Change who can see a document; it is hidden from search until its passages carry the change',
    params: documentParams,
    body: documentSharingSchema,
    response: documentDetailSchema,
  }),
  delete: defineEndpoint({
    method: 'DELETE',
    path: '/documents/:documentId',
    summary: 'Delete a document, its versions, chunks and files',
    params: documentParams,
    response: z.object({ deleted: z.literal(true) }),
  }),
  initiateUpload: defineEndpoint({
    method: 'POST',
    path: '/documents/uploads',
    summary: 'Get a presigned URL to upload a file to',
    body: z.object({
      fileName,
      mimeType: z.string().trim().min(1).max(255),
      sizeBytes: z.number().int().min(1, 'The file is empty').max(MAX_UPLOAD_BYTES),
      contentHash: sha256HexSchema,
      /** Set when the file will be a new version of this document. */
      documentId: z.uuid().optional(),
    }),
    response: uploadTicketSchema,
    status: 201,
  }),
  create: defineEndpoint({
    method: 'POST',
    path: '/documents',
    summary: 'Create a document from an uploaded file and queue it for indexing',
    body: z.object({
      uploadId: z.uuid(),
      collectionId: z.uuid(),
      fileName,
      title: z.string().trim().min(1).max(200).optional(),
      sharing: documentSharingSchema,
    }),
    response: documentSchema,
    status: 201,
  }),
  createVersion: defineEndpoint({
    method: 'POST',
    path: '/documents/:documentId/versions',
    summary: 'Add an uploaded file as the next version of a document and queue it for indexing',
    params: documentParams,
    body: z.object({ uploadId: z.uuid(), fileName }),
    response: documentSchema,
    status: 201,
  }),
};

export const collectionEndpoints = {
  list: defineEndpoint({
    method: 'GET',
    path: '/collections',
    summary: 'List the collections in the active workspace, by name',
    query: cursorQuerySchema,
    response: cursorPageSchema(collectionSchema),
  }),
  update: defineEndpoint({
    method: 'PATCH',
    path: '/collections/:collectionId',
    summary: 'Rename a collection',
    params: collectionParams,
    body: z.object({ name: collectionName }),
    response: collectionSchema,
  }),
  delete: defineEndpoint({
    method: 'DELETE',
    path: '/collections/:collectionId',
    summary: 'Delete an empty collection',
    params: collectionParams,
    response: z.object({ deleted: z.literal(true) }),
  }),
  create: defineEndpoint({
    method: 'POST',
    path: '/collections',
    summary: 'Create a collection',
    body: z.object({
      name: collectionName,
      description: z.string().trim().max(500).optional(),
    }),
    response: collectionSchema,
    status: 201,
  }),
};
