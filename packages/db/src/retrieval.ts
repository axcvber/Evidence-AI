import { sql } from 'drizzle-orm';
import { searchableChunks } from './access.js';
import { chunks, documents } from './schema/documents.js';
import type { Transaction } from './tenant-context.js';

// Hybrid retrieval: vector similarity and full-text rank in one query, each limited to the
// chunks the caller may see (searchableChunks: their ACL copy, the current ready version, no
// pending sharing change), merged with Reciprocal Rank Fusion. Permissions are a filter inside
// both lists, never applied to the results afterwards.

/** Candidates each list contributes before fusion. */
export const RETRIEVAL_LIST_SIZE = 50;
/** The usual RRF constant: damps the gap between the first ranks. */
export const RRF_K = 60;
export const MAX_RETRIEVAL_LIMIT = 50;

export interface HybridSearchParams {
  /** The caller's principals (loadUserPrincipals); empty means no results. */
  principals: readonly string[];
  /** The question as typed, for the keyword list. */
  text: string;
  /** The question's embedding, for the vector list. */
  embedding: readonly number[];
  /** Candidates to return, at most MAX_RETRIEVAL_LIMIT. */
  limit: number;
}

export interface RetrievalCandidate {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  collectionId: string;
  versionId: string;
  chunkIndex: number;
  text: string;
  headingPath: string[];
  pageStart: number | null;
  pageEnd: number | null;
  charStart: number;
  charEnd: number;
  /** RRF score: the sum of 1 / (RRF_K + rank) over the lists the chunk is in. */
  score: number;
  /** 1-based position in the vector list, or null if it wasn't in it. */
  semanticRank: number | null;
  /** 1-based position in the keyword list, or null if it wasn't in it. */
  keywordRank: number | null;
}

interface CandidateRow extends Record<string, unknown> {
  chunk_id: string;
  document_id: string;
  document_title: string;
  collection_id: string;
  version_id: string;
  chunk_index: number;
  text: string;
  heading_path: string[];
  page_start: number | null;
  page_end: number | null;
  char_start: number;
  char_end: number;
  score: number | string;
  semantic_rank: number | string | null;
  keyword_rank: number | string | null;
}

const rank = (value: number | string | null) => (value === null ? null : Number(value));

/**
 * The top `limit` chunks for a question, by RRF over a vector list and a keyword list. Runs in
 * the caller's tenant transaction, so RLS also limits it to the tenant.
 */
export async function hybridSearch(
  tx: Transaction,
  params: HybridSearchParams,
): Promise<RetrievalCandidate[]> {
  if (params.principals.length === 0) return [];
  const limit = Math.max(1, Math.min(params.limit, MAX_RETRIEVAL_LIMIT));

  // For this transaction only. Without an iterative scan, pgvector filters after reading
  // ef_search rows from the index, so a user who sees a small part of a large workspace would
  // get almost no vector results; with it, the scan continues until enough rows pass.
  await tx.execute(sql`select set_config('hnsw.iterative_scan', 'relaxed_order', true),
                              set_config('hnsw.ef_search', '100', true)`);

  const visible = searchableChunks(params.principals);
  const vector = sql`${`[${params.embedding.join(',')}]`}::vector`;
  // Any of the question's terms (stemmed, stop words dropped), so a natural question still
  // matches; chunks with more of the terms rank higher.
  const anyTerm = sql`nullif(replace(plainto_tsquery('english', ${params.text})::text, '&', '|'), '')::tsquery`;

  const result = await tx.execute<CandidateRow>(sql`
    with semantic_scan as materialized (
      select ${chunks.id} as id, ${chunks.embedding} <=> ${vector} as distance
      from ${chunks}
      where ${visible}
      order by distance
      limit ${RETRIEVAL_LIST_SIZE}
    ),
    semantic as (
      -- relaxed_order can return rows slightly out of order: sort again (+ 0 for Postgres 17).
      select id, row_number() over (order by distance + 0, id) as rank from semantic_scan
    ),
    keyword_query as (
      select ${anyTerm} as q
    ),
    keyword as (
      select ${chunks.id} as id,
             row_number() over (order by ts_rank_cd(${chunks.tsv}, kq.q, 1) desc, ${chunks.id}) as rank
      from ${chunks}, keyword_query kq
      where kq.q is not null and ${chunks.tsv} @@ kq.q and ${visible}
      order by rank
      limit ${RETRIEVAL_LIST_SIZE}
    ),
    fused as (
      select id,
             sum(1.0 / (${RRF_K} + rank)) as score,
             min(rank) filter (where list = 'semantic') as semantic_rank,
             min(rank) filter (where list = 'keyword') as keyword_rank
      from (
        select id, rank, 'semantic' as list from semantic
        union all
        select id, rank, 'keyword' as list from keyword
      ) ranked
      group by id
    )
    select c.id as chunk_id, c.document_id, d.title as document_title,
           d.collection_id, c.version_id, c.chunk_index, c.text, c.heading_path,
           c.page_start, c.page_end, c.char_start, c.char_end,
           f.score, f.semantic_rank, f.keyword_rank
    from fused f
    join ${chunks} c on c.id = f.id
    join ${documents} d on d.id = c.document_id
    order by f.score desc, c.id
    limit ${limit}
  `);

  return result.rows.map((row) => ({
    chunkId: row.chunk_id,
    documentId: row.document_id,
    documentTitle: row.document_title,
    collectionId: row.collection_id,
    versionId: row.version_id,
    chunkIndex: row.chunk_index,
    text: row.text,
    headingPath: row.heading_path,
    pageStart: row.page_start,
    pageEnd: row.page_end,
    charStart: row.char_start,
    charEnd: row.char_end,
    score: Number(row.score),
    semanticRank: rank(row.semantic_rank),
    keywordRank: rank(row.keyword_rank),
  }));
}
