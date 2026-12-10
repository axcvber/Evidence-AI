import type { ChatStage } from '@evidence/shared';
import { Loader2 } from 'lucide-react';

const stageLabels: Record<ChatStage, string> = {
  rewriting: 'Reading the conversation…',
  searching: 'Searching your documents…',
  answering: 'Writing the answer…',
  verifying: 'Checking citations…',
};

/** What the chat is doing while an answer is on its way. */
export function StageIndicator({ stage }: { stage: ChatStage }) {
  return (
    <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
      <Loader2 className="size-4 animate-spin" />
      {stageLabels[stage]}
    </p>
  );
}
