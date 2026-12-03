import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PassagePlainText, PassageText } from './passage-markdown';

const markdown = (text: string) => renderToStaticMarkup(<PassageText text={text} markdown />);

describe('PassageText', () => {
  it('renders Markdown passages: headings as labels, tables and emoji shortcodes', () => {
    const html = markdown(
      '##### Examples\n\n| **Value** | Looks like |\n|---|---|\n| :handshake: Collaboration | Unblocking a deliverable |',
    );
    expect(html).toContain('<p class="font-semibold">Examples</p>');
    expect(html).toContain(
      '<th class="border px-2 py-1 font-semibold"><strong>Value</strong></th>',
    );
    expect(html).toContain('🤝 Collaboration');
    expect(html).not.toContain(':handshake:');
  });

  it('never renders HTML from a passage', () => {
    const html = markdown(
      '<details><summary>Entitlement</summary>\n\n26 weeks</details>\n\n<img src=x onerror="alert(1)"> <script>alert(1)</script> [x](javascript:alert(1))',
    );
    expect(html).not.toMatch(/<(details|summary|img|script)\b/);
    expect(html).not.toContain('onerror');
    expect(html).not.toContain('javascript:');
    expect(html).toContain('26 weeks');
  });

  it('links out only to absolute http(s) URLs; relative links are text', () => {
    const html = markdown(
      'See [the handbook](https://handbook.gitlab.com/x) and [benefits](/benefits).',
    );
    expect(html).toContain(
      '<a href="https://handbook.gitlab.com/x" target="_blank" rel="noopener noreferrer" class="underline underline-offset-2">the handbook</a>',
    );
    expect(html).toContain('<span>benefits</span>');
    expect(html).not.toContain('href="/benefits"');
  });

  it('shows other passages (PDF, Word, text) as plain text, line breaks kept', () => {
    expect(
      renderToStaticMarkup(<PassageText text={'# not a heading\nline two'} markdown={false} />),
    ).toBe('<p class="whitespace-pre-wrap"># not a heading\nline two</p>');
  });
});

describe('PassagePlainText', () => {
  it('drops the Markdown syntax for previews', () => {
    expect(
      renderToStaticMarkup(<PassagePlainText text={'## Leave\n**16 weeks** :tada: [paid](/x)'} />),
    ).toBe('Leave\n16 weeks 🎉 paid');
  });
});
