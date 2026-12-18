import { type AskUIMessage, textOf } from '../lib/chat-message';
import { MessageHeader } from './message-header';

/** Your question: a bubble on the right. */
export function UserMessage({ message }: { message: AskUIMessage }) {
  return (
    <div className="flex flex-col items-end gap-1.5">
      <MessageHeader message={message} author="You" />
      <p className="max-w-[85%] rounded-2xl bg-secondary px-4 py-2 whitespace-pre-wrap text-secondary-foreground">
        {textOf(message)}
      </p>
    </div>
  );
}
