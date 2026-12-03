'use client';

import type { ConversationSummary } from '@evidence/shared';
import { ROUTES, withQuery } from '@evidence/shared';
import { MessageSquare, Search, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { ApiErrorAlert } from '@/components/api-error-alert';
import { ConfirmButton } from '@/components/confirm-button';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useConversations, useDeleteConversation } from '@/features/ask/queries';
import { useWorkspace } from '@/features/workspace/workspace-context';

const SEARCH_DELAY_MS = 300;

const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });

function ago(iso: string): string {
  const minutes = Math.round((new Date(iso).getTime() - Date.now()) / 60_000);
  if (Math.abs(minutes) < 1) return 'just now';
  if (Math.abs(minutes) < 60) return relative.format(minutes, 'minute');
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 24) return relative.format(hours, 'hour');
  const days = Math.round(hours / 24);
  if (Math.abs(days) < 31) return relative.format(days, 'day');
  return new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' });
}

/** Your past conversations (nobody else sees them), searchable, newest activity first. */
export function HistoryPage() {
  const router = useRouter();
  const pathname = usePathname();
  const q = useSearchParams().get('q') ?? '';
  const [input, setInput] = useState(q);
  const conversations = useConversations(q.trim());

  // The search goes into the URL once typing pauses.
  useEffect(() => {
    if (input.trim() === q.trim()) return;
    const timer = setTimeout(() => {
      router.replace(withQuery(pathname, { q: input.trim() || undefined }), { scroll: false });
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [input, q, pathname, router]);

  const items = conversations.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <PageHeader
        title="History"
        description="Your past conversations. They're private: nobody else in the workspace sees them."
      />
      <div className="relative">
        <Search className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          type="search"
          aria-label="Search conversations"
          placeholder="Search questions and answers"
          className="pl-8"
          value={input}
          onChange={(e) => setInput(e.target.value)}
        />
      </div>
      {conversations.error && <ApiErrorAlert error={conversations.error} capability="ask" />}
      {conversations.isPending ? (
        <div className="space-y-2">
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
        </div>
      ) : items.length === 0 && !conversations.error ? (
        <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">
          {q ? 'No conversations match.' : 'No conversations yet. Ask a question to start one.'}
        </p>
      ) : (
        <ul className="divide-y rounded-md border">
          {items.map((conversation) => (
            <ConversationRow key={conversation.id} conversation={conversation} />
          ))}
        </ul>
      )}
      {conversations.hasNextPage && (
        <Button
          variant="outline"
          className="self-center"
          disabled={conversations.isFetchingNextPage}
          onClick={() => void conversations.fetchNextPage()}
        >
          Load more
        </Button>
      )}
    </div>
  );
}

function ConversationRow({ conversation }: { conversation: ConversationSummary }) {
  const { workspace } = useWorkspace();
  const remove = useDeleteConversation();
  const href = withQuery(ROUTES.WORKSPACE(workspace.slug).ASK, { c: conversation.id });
  return (
    <li className="flex items-center gap-3 px-3 py-2">
      <MessageSquare className="size-4 shrink-0 text-muted-foreground" />
      <Link href={href} className="min-w-0 flex-1 py-1 hover:underline">
        <span className="block truncate font-medium">{conversation.title}</span>
        <span className="block text-xs text-muted-foreground">{ago(conversation.updatedAt)}</span>
      </Link>
      <ConfirmButton
        variant="ghost"
        title="Delete this conversation?"
        description={`"${conversation.title}" and its answers and feedback are deleted for good.`}
        confirmLabel="Delete"
        onConfirm={async () => {
          try {
            await remove.mutateAsync(conversation.id);
            toast.success('Conversation deleted');
            return true;
          } catch {
            toast.error("The conversation wasn't deleted. Please try again.");
            return false;
          }
        }}
      >
        <Trash2 />
        <span className="sr-only">Delete</span>
      </ConfirmButton>
    </li>
  );
}
