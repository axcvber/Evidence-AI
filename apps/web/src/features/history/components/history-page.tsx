'use client';

import type { ConversationSummary } from '@evidence/shared';

import { useConversations, useDeleteConversation } from '@/features/ask/api/queries';
import { useWorkspace } from '@/features/workspace/context/workspace-context';
import { ROUTES, withQuery } from '@evidence/shared';
import { MessageSquare, Search, Trash2 } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { ApiErrorAlert } from '@/components/api-error-alert';
import { ConfirmButton } from '@/components/confirm-button';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { ListSkeleton } from '@/components/list-skeleton';
import { Input } from '@/components/ui/input';
import { timeAgo } from '@/lib/time';
import Link from 'next/link';

const SEARCH_DELAY_MS = 300;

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
    <div className="flex flex-col gap-6">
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
        <ListSkeleton count={6} />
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
        {/* The server's "now" is a moment earlier than the browser's. */}
        <span className="block text-xs text-muted-foreground" suppressHydrationWarning>
          {timeAgo(conversation.updatedAt)}
        </span>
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
