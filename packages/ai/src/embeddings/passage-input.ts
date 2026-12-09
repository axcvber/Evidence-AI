/** A stored passage and where it sits: its document's title and the headings above it. */
export interface PassageContext {
  title: string;
  headingPath: string[];
  text: string;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * What the embedding model and the reranker read for a passage: "Title > Heading > Subheading",
 * a blank line, then the passage. A section headed only "Mission" says little without its
 * document ("GitLab Mission"), so the title leads (once: a first heading that repeats it is
 * dropped). Indexing and reranking must build it the same way; changing it means re-embedding
 * every chunk (`pnpm reembed`), since new versions reuse stored vectors of unchanged chunks.
 */
export function passageInput(passage: PassageContext): string {
  const [first, ...rest] = passage.headingPath;
  const headings = first !== undefined && same(first, passage.title) ? rest : passage.headingPath;
  const context = [passage.title.trim(), ...headings].filter((part) => part.length > 0);
  return context.length > 0 ? `${context.join(' > ')}\n\n${passage.text}` : passage.text;
}
