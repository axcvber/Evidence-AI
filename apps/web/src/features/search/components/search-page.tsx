'use client';

import { withQuery } from '@evidence/shared';
import { ArrowRight, Search } from 'lucide-react';
import { usePathname, useRouter } from 'next/navigation';
import { useState, type SubmitEvent } from 'react';
import { ApiErrorAlert } from '@/components/api-error-alert';
import { ListSkeleton } from '@/components/list-skeleton';
import { PageHeader } from '@/components/page-header';
import { PromptBar, PromptBarButton, PromptBarInput } from '@/components/prompt-bar';
import { Card, CardContent } from '@/components/ui/card';
import { useCollections } from '@/features/documents/api/queries';
import { useSearch } from '../api/queries';
import type { SearchParams } from '../lib/search-params';
import { useSearchUrl } from '../hooks/use-search-url';
import { ResultCard } from './result-card';
import { SearchFilters } from './search-filters';

/**
 * Search: passages from the documents the user can read, by words and meaning. The question
 * and filters live in the URL, so a search can be shared and Back works.
 */
export function SearchPage() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchUrl();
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
      <form onSubmit={onSubmit} role="search">
        <PromptBar
          icon={<Search />}
          action={
            <PromptBarButton type="submit" aria-label="Search" disabled={draft.trim() === ''}>
              <ArrowRight />
            </PromptBarButton>
          }
        >
          <PromptBarInput
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="e.g. How many weeks of parental leave do we get?"
            aria-label="Question"
            maxLength={500}
          />
        </PromptBar>
      </form>
      <SearchFilters params={params} onChange={(next) => go(next, 'replace')} />

      {search.error && <ApiErrorAlert error={search.error} capability="search" />}
      {params.q.trim() === '' ? (
        <p className="text-sm text-muted-foreground">
          Ask a question or type a few words. Results show the passages that match best, with the
          matching words highlighted.
        </p>
      ) : search.isPending ? (
        <ListSkeleton count={6} itemClassName="h-28" />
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
