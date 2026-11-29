import { getEncoding, Tiktoken } from 'js-tiktoken';

// cl100k_base is the encoding of text-embedding-3-small, so counts match what OpenAI bills
// and its 8,191-token input limit.
let encoding: Tiktoken | undefined;

export function countTokens(text: string): number {
  encoding ??= getEncoding('cl100k_base');
  return encoding.encode(text).length;
}
