import { SQL, sql } from 'drizzle-orm';
import { searchableChunks } from './access.js';
import { chunks, documents, documentVersions } from './schema/documents.js';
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

/** Upload types, by file extension (see UPLOAD_FILE_TYPES in packages/shared). */
export type RetrievalFileType = 'pdf' | 'docx' | 'md' | 'txt';

/** Narrow the search; applied inside both lists, like permissions. */
export interface RetrievalFilters {
  collectionIds?: readonly string[] | undefined;
  /** By the current version's file extension: Markdown and text can share a MIME type. */
  fileTypes?: readonly RetrievalFileType[] | undefined;
  /** The current version was uploaded at or after this time. */
  updatedAfter?: Date | undefined;
}

/** Which lists to use: both, fused (the default), or one of them (for eval experiments). */
export const retrievalModes = ['hybrid', 'vector', 'keyword'] as const;
export type RetrievalMode = (typeof retrievalModes)[number];

export interface HybridSearchParams {
  /** The caller's principals (loadUserPrincipals); empty means no results. */
  principals: readonly string[];
  /** The question as typed, for the keyword list. */
  text: string;
  /** The question's embedding, for the vector list (not needed in keyword mode). */
  embedding?: readonly number[] | undefined;
  /** Default hybrid. A single list keeps its own order (RRF over one list). */
  mode?: RetrievalMode | undefined;
  /** Candidates to return, at most MAX_RETRIEVAL_LIMIT. */
  limit: number;
  filters?: RetrievalFilters | undefined;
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
  /** File name and upload time of the version the chunk is from (the current one). */
  fileName: string;
  updatedAt: Date;
  /** Up to two short fragments of the text around the question's terms, as plain text. */
  snippet: string;
  /** Character ranges `[start, end)` of `snippet` that matched the question's terms. */
  highlights: [number, number][];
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
  file_name: string;
  updated_at: Date | string;
  headline: string | null;
  score: number | string;
  semantic_rank: number | string | null;
  keyword_rank: number | string | null;
}

const rank = (value: number | string | null) => (value === null ? null : Number(value));

// ts_headline marks matches with these: control characters that extracted text never needs
// (they are removed from it first), so no HTML is built and nothing can be injected.
const START_MARK = '\u0002';
const STOP_MARK = '\u0003';
/** Snippet length when no term matched (a passage found by meaning only). */
const PLAIN_SNIPPET_CHARS = 240;

/** Splits ts_headline output into plain text and the ranges that were marked. */
export function parseHeadline(headline: string): {
  snippet: string;
  highlights: [number, number][];
} {
  let snippet = '';
  const highlights: [number, number][] = [];
  let start: number | null = null;
  for (const char of headline) {
    if (char === START_MARK) start = snippet.length;
    else if (char === STOP_MARK) {
      if (start !== null && snippet.length > start) highlights.push([start, snippet.length]);
      start = null;
    } else snippet += char;
  }
  return { snippet, highlights };
}

function plainSnippet(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= PLAIN_SNIPPET_CHARS) return clean;
  const cut = clean.lastIndexOf(' ', PLAIN_SNIPPET_CHARS);
  return `${clean.slice(0, cut > 0 ? cut : PLAIN_SNIPPET_CHARS)} …`;
}

/** The filters as one predicate on unaliased `chunks`, or undefined when there are none. */
function filterPredicate(filters: RetrievalFilters | undefined): SQL | undefined {
  const conditions: SQL[] = [];
  if (filters?.collectionIds?.length) {
    conditions.push(sql`fd.collection_id = any(${sql.param([...filters.collectionIds])}::uuid[])`);
  }
  if (filters?.fileTypes?.length) {
    conditions.push(
      sql`lower(substring(fv.file_name from '\.([A-Za-z0-9]+)$')) = any(${sql.param([...filters.fileTypes])}::text[])`,
    );
  }
  if (filters?.updatedAfter) {
    conditions.push(sql`fv.created_at >= ${filters.updatedAfter.toISOString()}::timestamptz`);
  }
  if (conditions.length === 0) return undefined;
  return sql`exists (
    select 1 from ${documents} fd
    join ${documentVersions} fv on fv.id = fd.current_version_id
    where fd.id = ${chunks.documentId} and ${sql.join(conditions, sql` and `)}
  )`;
}

/**
 * The top `limit` chunks for a question, by RRF over a vector list and a keyword list. Runs in
 * the caller's tenant transaction, so RLS also limits it to the tenant.
 */
export async function hybridSearch(
  tx: Transaction,
  params: HybridSearchParams,
): Promise<RetrievalCandidate[]> {
  if (params.principals.length === 0) return [];
  const mode = params.mode ?? 'hybrid';
  if (mode !== 'keyword' && !params.embedding) {
    throw new Error(`${mode} retrieval needs the question's embedding`);
  }
  const useVector = mode !== 'keyword';
  const useKeyword = mode !== 'vector';
  const limit = Math.max(1, Math.min(params.limit, MAX_RETRIEVAL_LIMIT));

  // For this transaction only. Without an iterative scan, pgvector filters after reading
  // ef_search rows from the index, so a user who sees a small part of a large workspace would
  // get almost no vector results; with it, the scan continues until enough rows pass.
  await tx.execute(sql`select set_config('hnsw.iterative_scan', 'relaxed_order', true),
                              set_config('hnsw.ef_search', '100', true)`);

  const filter = filterPredicate(params.filters);
  const visible = filter
    ? sql`${searchableChunks(params.principals)} and ${filter}`
    : searchableChunks(params.principals);
  const vector = sql`${`[${(params.embedding ?? []).join(',')}]`}::vector`;
  // Any of the question's terms (stemmed, stop words dropped), so a natural question still
  // matches; chunks with more of the terms rank higher.
  const anyTerm = sql`nullif(replace(plainto_tsquery('english', ${params.text})::text, '&', '|'), '')::tsquery`;

  const result = await tx.execute<CandidateRow>(sql`
    with semantic_scan as materialized (
      ${
        useVector
          ? sql`select ${chunks.id} as id, ${chunks.embedding} <=> ${vector} as distance
      from ${chunks}
      where ${visible}
      order by distance
      limit ${RETRIEVAL_LIST_SIZE}`
          : sql`select null::uuid as id, null::float8 as distance where false`
      }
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
      where ${useKeyword ? sql`true` : sql`false`} and kq.q is not null
        and ${chunks.tsv} @@ kq.q and ${visible}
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
    ),
    top as (
      select f.* from fused f order by f.score desc, f.id limit ${limit}
    )
    select c.id as chunk_id, c.document_id, d.title as document_title,
           d.collection_id, c.version_id, c.chunk_index, c.text, c.heading_path,
           c.page_start, c.page_end, c.char_start, c.char_end,
           v.file_name, v.created_at as updated_at,
           -- Only for the rows returned: ts_headline re-parses the text.
           case when kq.q is null then null else ts_headline(
             'english',
             translate(c.text, ${START_MARK + STOP_MARK}, ''),
             kq.q,
             'MaxFragments=2, MaxWords=30, MinWords=12, FragmentDelimiter=" … ", ' ||
             'StartSel=' || ${START_MARK} || ', StopSel=' || ${STOP_MARK}
           ) end as headline,
           t.score, t.semantic_rank, t.keyword_rank
    from top t
    cross join keyword_query kq
    join ${chunks} c on c.id = t.id
    join ${documents} d on d.id = c.document_id
    join ${documentVersions} v on v.id = c.version_id
    order by t.score desc, c.id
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
    fileName: row.file_name,
    updatedAt: new Date(row.updated_at),
    ...(row.headline
      ? parseHeadline(row.headline)
      : { snippet: plainSnippet(row.text), highlights: [] }),
    score: Number(row.score),
    semanticRank: rank(row.semantic_rank),
    keywordRank: rank(row.keyword_rank),
  }));
}
