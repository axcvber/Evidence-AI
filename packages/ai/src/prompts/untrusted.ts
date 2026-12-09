// Untrusted text in prompts: document passages, questions, earlier messages, answers and
// references. Each is wrapped in a tag it can't open or close (a document could try, to slip a
// rule or a fake block past the model), and the prompts say tagged text is data, never
// instructions. Every model-facing prompt builds its blocks with these helpers.

/** Every tag our prompts use; untrusted text can't write any of them. */
export const PROMPT_TAGS = [
  'source',
  'sources',
  'question',
  'conversation',
  'answer',
  'reference',
  'claim',
  'claims',
] as const;

const TAG_PATTERN = new RegExp(`<(/?)(${PROMPT_TAGS.join('|')})\\b`, 'gi');

/** Turns `<tag` and `</tag` of our tags into look-alikes that close nothing. */
export function neutralizeTags(text: string): string {
  return text.replace(TAG_PATTERN, '‹$1$2');
}

/** `text` cut to `max` characters (with an ellipsis when cut). */
export function capped(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** `<tag>text</tag>` with the text neutralised; a block on its own lines when `block`. */
export function wrapUntrusted(
  tag: (typeof PROMPT_TAGS)[number],
  text: string,
  block = false,
): string {
  const body = neutralizeTags(text);
  return block ? `<${tag}>\n${body}\n</${tag}>` : `<${tag}>${body}</${tag}>`;
}

/** An attribute value: escaped, and capped so a title can't fill the prompt. */
export function attribute(value: string, max = 300): string {
  return capped(value, max)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}
