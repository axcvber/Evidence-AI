const EXCERPT_CHARS = 300;

/** The start of a passage, for source previews. */
export function excerptOf(text: string): string {
  return text.length > EXCERPT_CHARS ? `${text.slice(0, EXCERPT_CHARS)}…` : text;
}
