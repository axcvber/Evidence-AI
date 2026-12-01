/** A handbook page ready to upload: its title and Markdown body. */
export interface CleanPage {
  title: string | null;
  body: string;
}

const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;
/** Hugo shortcode tags, e.g. `{{< note >}}`, `{{% /alert %}}`; their inner text is kept. */
const SHORTCODE = /\{\{[<%][\s\S]*?[%>]\}\}/g;

/** The `title:` of YAML front matter, quoted or not. Other keys are ignored. */
function frontMatterTitle(frontMatter: string): string | null {
  const match = /^title:\s*(.+?)\s*$/m.exec(frontMatter);
  if (!match?.[1]) return null;
  const raw = match[1];
  const quoted = /^(["'])(.*)\1$/.exec(raw);
  const title = (quoted?.[2] ?? raw).replace(/\\"/g, '"').trim();
  return title === '' ? null : title;
}

/**
 * Turns a Hugo handbook page into plain Markdown: reads the title from the front matter and
 * removes it, removes shortcode tags, and collapses the blank lines they leave behind.
 */
export function cleanMarkdown(source: string): CleanPage {
  const frontMatter = FRONT_MATTER.exec(source);
  const title = frontMatter?.[1] ? frontMatterTitle(frontMatter[1]) : null;
  const body = (frontMatter ? source.slice(frontMatter[0].length) : source)
    .replace(SHORTCODE, '')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { title, body: `${body}\n` };
}
