import { describe, expect, it } from 'vitest';
import { isConversationId } from './conversation-id';

describe('isConversationId', () => {
  it('accepts a UUID', () => {
    expect(isConversationId('68cabf04-95e3-4ea0-b6e9-9dea1ce8e5aa')).toBe(true);
  });

  it('refuses anything else', () => {
    expect(isConversationId('68cabf04-95e3-4ea0-b6e9-9dea1ce8e5aa2')).toBe(false);
    expect(isConversationId('nope')).toBe(false);
    expect(isConversationId('')).toBe(false);
  });
});
