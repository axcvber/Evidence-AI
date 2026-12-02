'use client';

import type { SearchCandidate } from '@evidence/shared';
import { ROUTES, withQuery } from '@evidence/shared';
import { FileText, Search } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useState, type SubmitEvent } from 'react';
import { ApiErrorAlert } from '@/components/api-error-alert';
import { PageHeader } from '@/components/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { useCollections } from '@/features/documents/queries';
import {
  SearchDate,
  searchDates,
  SearchFileType,
  searchFileTypes,
  SearchParams,
  useSearch,
} from '@/features/search/queries';
import { useWorkspace } from '@/features/workspace/workspace-context';

const ANY = 'any';

const typeLabels: Record<SearchFileType, string> = {
  pdf: 'PDF',
  docx: 'Word',
  md: 'Markdown',
  txt: 'Text',
};

const dateLabels: Record<SearchDate, string> = {
  '7d': 'Past week',
  '30d': 'Past month',
  '365d': 'Past year',
};

const isFileType = (value: string | null): value is SearchFileType =>
  (searchFileTypes as readonly (string | null)[]).includes(value);
const isDate = (value: string | null): value is SearchDate =>
  value !== null && value in searchDates;

/** The question and filters from the URL; unknown values are ignored. */
function useUrlParams(): SearchParams {
  const params = useSearchParams();
  const type = params.get('type');
  const date = params.get('date');
  return {
    q: params.get('q') ?? '',
    collection: params.get('collection') ?? undefined,
    type: isFileType(type) ? type : undefined,
    date: isDate(date) ? date : undefined,
  };
}

function fileTypeOf(fileName: string): string {
  const extension = /\.([A-Za-z0-9]+)$/.exec(fileName)?.[1]?.toLowerCase() ?? '';
  return isFileType(extension) ? typeLabels[extension] : extension.toUpperCase();
}

const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });

function updatedAgo(iso: string): string {
  const days = Math.round((new Date(iso).getTime() - Date.now()) / (24 * 3600 * 1000));
  if (Math.abs(days) < 1) return 'updated today';
  if (Math.abs(days) < 31) return `updated ${relative.format(days, 'day')}`;
  if (Math.abs(days) < 365) return `updated ${relative.format(Math.round(days / 30), 'month')}`;
  return `updated ${relative.format(Math.round(days / 365), 'year')}`;
}

function pages(result: SearchCandidate): string | null {
  if (result.pageStart === null) return null;
  return result.pageEnd !== null && result.pageEnd !== result.pageStart
    ? `pp. ${String(result.pageStart)}–${String(result.pageEnd)}`
    : `p. ${String(result.pageStart)}`;
}

/** The snippet with its matched terms in <mark>; plain text, never HTML. */
function Snippet({ text, highlights }: { text: string; highlights: [number, number][] }) {
  const parts: React.ReactNode[] = [];
  let at = 0;
  for (const [start, end] of highlights) {
    if (start < at || end > text.length) continue;
    if (start > at) parts.push(text.slice(at, start));
    parts.push(
      <mark key={start} className="rounded-sm bg-yellow-200 px-0.5 dark:bg-yellow-900">
        {text.slice(start, end)}
      </mark>,
    );
    at = end;
  }
  if (at < text.length) parts.push(text.slice(at));
  return <p className="text-sm leading-relaxed">{parts}</p>;
}

/** Which list found the passage: words, meaning, or both (hybrid search at work). */
function MatchHint({ result }: { result: SearchCandidate }) {
  const label =
    result.keywordRank !== null && result.semanticRank !== null
      ? 'Words and meaning'
      : result.keywordRank !== null
        ? 'Words'
        : 'Meaning';
  return (
    <Badge variant="outline" className="font-normal text-muted-foreground">
      {label}
    </Badge>
  );
}

function ResultCard({
  result,
  collectionName,
}: {
  result: SearchCandidate;
  collectionName: string | undefined;
}) {
  const { workspace } = useWorkspace();
  const href = withQuery(ROUTES.WORKSPACE(workspace.slug).DOCUMENT(result.documentId), {
    version: result.versionId,
    passage: String(result.chunkIndex),
  });
  const details = [
    collectionName,
    fileTypeOf(result.fileName),
    updatedAgo(result.updatedAt),
    pages(result),
  ].filter(Boolean);
  return (
    <Card data-testid="search-result">
      <CardContent className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <FileText className="size-4 shrink-0 text-muted-foreground" />
          <Link href={href} className="font-medium hover:underline">
            {result.documentTitle}
          </Link>
          <MatchHint result={result} />
        </div>
        <p className="text-xs text-muted-foreground">{details.join(' · ')}</p>
        {result.headingPath.length > 0 && (
          <p className="text-xs text-muted-foreground">{result.headingPath.join(' › ')}</p>
        )}
        <Snippet text={result.snippet} highlights={result.highlights} />
      </CardContent>
    </Card>
  );
}

function Filters({
  params,
  onChange,
}: {
  params: SearchParams;
  onChange: (next: SearchParams) => void;
}) {
  const collections = useCollections().data?.items ?? [];
  const filtered = Boolean(params.collection ?? params.type ?? params.date);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select
        value={params.collection ?? ANY}
        onValueChange={(value) =>
          onChange({ ...params, collection: value === ANY ? undefined : value })
        }
      >
        <SelectTrigger className="w-52" aria-label="Collection">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ANY}>All collections</SelectItem>
          {collections.map((collection) => (
            <SelectItem key={collection.id} value={collection.id}>
              {collection.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select
        value={params.type ?? ANY}
        onValueChange={(value) =>
          onChange({ ...params, type: isFileType(value) ? value : undefined })
        }
      >
        <SelectTrigger className="w-36" aria-label="Type">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ANY}>Any type</SelectItem>
          {searchFileTypes.map((type) => (
            <SelectItem key={type} value={type}>
              {typeLabels[type]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select
        value={params.date ?? ANY}
        onValueChange={(value) => onChange({ ...params, date: isDate(value) ? value : undefined })}
      >
        <SelectTrigger className="w-36" aria-label="Updated">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ANY}>Any time</SelectItem>
          {(Object.keys(dateLabels) as SearchDate[]).map((date) => (
            <SelectItem key={date} value={date}>
              {dateLabels[date]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {filtered && (
        <Button variant="ghost" size="sm" onClick={() => onChange({ q: params.q })}>
          Clear filters
        </Button>
      )}
    </div>
  );
}

export function SearchPage() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useUrlParams();
  const [draft, setDraft] = useState(params.q);
  const search = useSearch(params);
  const collectionNames = new Map(
    (useCollections().data?.items ?? []).map((collection) => [collection.id, collection.name]),
  );

  // The URL holds the search, so results can be shared and Back works.
  const go = (next: SearchParams, mode: 'push' | 'replace') => {
    const url = withQuery(pathname, {
      q: next.q.trim() || undefined,
      collection: next.collection,
      type: next.type,
      date: next.date,
    });
    if (mode === 'push') router.push(url);
    else router.replace(url);
  };

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    go({ ...params, q: draft }, 'push');
  }

  const results = search.data ?? [];
  const filtered = Boolean(params.collection ?? params.type ?? params.date);

  return (
    <>
      <PageHeader
        title="Search"
        description="Find passages in the documents shared with you, by their words and their meaning."
      />
      <form className="flex gap-2" onSubmit={onSubmit} role="search">
        <Input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="e.g. How many weeks of parental leave do we get?"
          aria-label="Question"
          maxLength={500}
        />
        <Button type="submit" disabled={draft.trim() === ''}>
          <Search /> Search
        </Button>
      </form>
      <Filters params={params} onChange={(next) => go(next, 'replace')} />

      {search.error && <ApiErrorAlert error={search.error} capability="search" />}
      {params.q.trim() === '' ? (
        <p className="text-sm text-muted-foreground">
          Ask a question or type a few words. Results show the passages that match best, with the
          matching words highlighted.
        </p>
      ) : search.isPending ? (
        <div className="space-y-2">
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
        </div>
      ) : search.isSuccess && results.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            {filtered
              ? 'No passages match. Try other words or clear the filters.'
              : 'No passages match. Try other words.'}
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-2">
          {results.map((result) => (
            <ResultCard
              key={result.chunkId}
              result={result}
              collectionName={collectionNames.get(result.collectionId)}
            />
          ))}
        </div>
      )}
    </>
  );
}
