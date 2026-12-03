import type { ReactNode } from 'react';
import Markdown, { type Components } from 'react-markdown';
import remarkGemoji from 'remark-gemoji';
import remarkGfm from 'remark-gfm';
import { cn } from '@/lib/utils';

// Passages are slices of the documents' Markdown. Raw HTML in them (`<details>`, `<br>`) is
// dropped, never rendered; GitLab-style `:emoji:` shortcodes become emoji.
const plugins = [remarkGfm, remarkGemoji];

const isExternal = (href: string | undefined): href is string =>
  href !== undefined && /^https?:\/\//i.test(href);

/** A heading inside a passage is a label, not a page heading. */
function PassageHeading({ children }: { children?: ReactNode }) {
  return <p className="font-semibold">{children}</p>;
}

const components: Components = {
  h1: PassageHeading,
  h2: PassageHeading,
  h3: PassageHeading,
  h4: PassageHeading,
  h5: PassageHeading,
  h6: PassageHeading,
  p: ({ children }) => <p>{children}</p>,
  ul: ({ children }) => <ul className="list-disc space-y-1 pl-5">{children}</ul>,
  ol: ({ children }) => <ol className="list-decimal space-y-1 pl-5">{children}</ol>,
  // Links relative to the source site would point into this app: show them as text.
  a: ({ href, children }) =>
    isExternal(href) ? (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="underline underline-offset-2"
      >
        {children}
      </a>
    ) : (
      <span>{children}</span>
    ),
  img: ({ alt }) => (alt ? <span className="italic">[{alt}]</span> : null),
  code: ({ children }) => (
    <code className="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]">{children}</code>
  ),
  pre: ({ children }) => (
    <pre className="overflow-x-auto rounded-md bg-muted p-2 text-xs [&_code]:bg-transparent [&_code]:p-0">
      {children}
    </pre>
  ),
  blockquote: ({ children }) => (
    <blockquote className="border-l-2 pl-3 text-muted-foreground">{children}</blockquote>
  ),
  hr: () => <hr className="border-border" />,
  table: ({ children }) => (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-left text-xs">{children}</table>
    </div>
  ),
  th: ({ children }) => <th className="border px-2 py-1 font-semibold">{children}</th>,
  td: ({ children }) => <td className="border px-2 py-1 align-top">{children}</td>,
};

/** A passage's Markdown, rendered compactly (headings as bold labels, tables scroll). */
export function PassageMarkdown({ text, className }: { text: string; className?: string }) {
  return (
    <div className={cn('space-y-2 break-words', className)}>
      <Markdown remarkPlugins={plugins} components={components} skipHtml>
        {text}
      </Markdown>
    </div>
  );
}

/** A passage's text without its Markdown syntax, for one-line previews and excerpts. */
export function PassagePlainText({ text }: { text: string }) {
  return (
    <Markdown remarkPlugins={plugins} allowedElements={[]} unwrapDisallowed skipHtml>
      {text}
    </Markdown>
  );
}

/** Passages of Markdown uploads are Markdown; PDF, Word and text passages are plain text. */
export function PassageText({
  text,
  markdown,
  className,
}: {
  text: string;
  markdown: boolean;
  className?: string;
}) {
  return markdown ? (
    <PassageMarkdown text={text} className={className} />
  ) : (
    <p className={cn('whitespace-pre-wrap', className)}>{text}</p>
  );
}
