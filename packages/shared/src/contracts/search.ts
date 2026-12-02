import { z } from 'zod';
import { UPLOAD_FILE_TYPES, UploadFileType } from '../documents.js';
import { defineEndpoint } from './define.js';

export const searchFileTypeSchema = z.enum(
  Object.keys(UPLOAD_FILE_TYPES) as [UploadFileType, ...UploadFileType[]],
);

/** Most candidates one retrieval returns (MAX_RETRIEVAL_LIMIT in packages/db). */
export const MAX_SEARCH_RESULTS = 50;

/** A passage retrieval found, with where it ranked in each list. */
export const searchCandidateSchema = z.object({
  chunkId: z.uuid(),
  documentId: z.uuid(),
  documentTitle: z.string(),
  collectionId: z.uuid(),
  versionId: z.uuid(),
  chunkIndex: z.number().int().min(0),
  text: z.string(),
  headingPath: z.array(z.string()),
  pageStart: z.number().int().nullable(),
  pageEnd: z.number().int().nullable(),
  charStart: z.number().int().min(0),
  charEnd: z.number().int().min(0),
  /** File name and upload time of the version searched (the document's current one). */
  fileName: z.string(),
  updatedAt: z.iso.datetime(),
  /** Short plain-text fragments of the passage around the question's terms. */
  snippet: z.string(),
  /** `[start, end)` character ranges of `snippet` that matched the question's terms. */
  highlights: z.array(z.tuple([z.number().int().min(0), z.number().int().min(0)])),
  /** Reciprocal Rank Fusion score; higher is better. */
  score: z.number(),
  /** 1-based rank in the vector list, or null if it wasn't in it. */
  semanticRank: z.number().int().min(1).nullable(),
  /** 1-based rank in the keyword list, or null if it wasn't in it. */
  keywordRank: z.number().int().min(1).nullable(),
  /** The reranker's relevance score and 1-based rank; null when results weren't reranked. */
  rerankScore: z.number().nullable(),
  rerankRank: z.number().int().min(1).nullable(),
});

export type SearchCandidate = z.output<typeof searchCandidateSchema>;

export const searchEndpoints = {
  search: defineEndpoint({
    method: 'POST',
    path: '/search',
    summary:
      'Hybrid retrieval (vector + full-text, Reciprocal Rank Fusion) over the passages you can read',
    body: z.object({
      query: z.string().trim().min(1, 'Enter a question').max(500),
      limit: z.number().int().min(1).max(MAX_SEARCH_RESULTS).default(40),
      // Applied inside the retrieval query, like permissions.
      collectionIds: z.array(z.uuid()).max(20).optional(),
      fileTypes: z.array(searchFileTypeSchema).max(4).optional(),
      /** Only documents whose current version was uploaded at or after this time. */
      updatedAfter: z.iso.datetime().optional(),
      /** Rerank the candidates (when a reranker is configured); false keeps the hybrid order. */
      rerank: z.boolean().default(true),
    }),
    response: z.object({
      results: z.array(searchCandidateSchema),
      /** False when no reranker is configured, it was turned off, or it failed (hybrid order). */
      reranked: z.boolean(),
    }),
    // A search changes nothing; POST keeps questions out of URLs and access logs.
    status: 200,
  }),
};
