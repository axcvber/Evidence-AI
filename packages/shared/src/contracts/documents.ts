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

export const documentSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  collectionId: z.uuid(),
  status: documentStatusSchema,
  fileName: z.string(),
  sizeBytes: z.number().int().min(0),
  createdAt: z.iso.datetime(),
});

export type DocumentSummary = z.output<typeof documentSchema>;

/** Who can see a document: everyone in the workspace, or members of the chosen groups. */
export const documentSharingSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('workspace') }),
  z.object({
    type: z.literal('groups'),
    groupIds: z.array(z.uuid()).min(1, 'Choose at least one group').max(50),
  }),
]);

export type DocumentSharing = z.output<typeof documentSharingSchema>;

export const uploadTicketSchema = z.object({
  uploadId: z.uuid(),
  /** Presigned URL: PUT the file here with exactly `headers`. */
  url: z.url(),
  headers: z.record(z.string(), z.string()),
  expiresAt: z.iso.datetime(),
});

export type UploadTicket = z.output<typeof uploadTicketSchema>;

export const documentEndpoints = {
  initiateUpload: defineEndpoint({
    method: 'POST',
    path: '/documents/uploads',
    summary: 'Get a presigned URL to upload a file to',
    body: z.object({
      fileName,
      mimeType: z.string().trim().min(1).max(255),
      sizeBytes: z.number().int().min(1, 'The file is empty').max(MAX_UPLOAD_BYTES),
      contentHash: sha256HexSchema,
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
};

export const collectionEndpoints = {
  list: defineEndpoint({
    method: 'GET',
    path: '/collections',
    summary: 'List the collections in the active workspace, by name',
    query: cursorQuerySchema,
    response: cursorPageSchema(collectionSchema),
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
