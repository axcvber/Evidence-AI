import { describe, expect, it } from 'vitest';
import { cleanMarkdown } from './clean-markdown.js';

describe('cleanMarkdown', () => {
  it('reads the title from the front matter and removes it', () => {
    const page = cleanMarkdown(
      '---\ntitle: "Team Member Relations at GitLab"\ndescription: "Safe and neutral"\n---\n\n## Philosophy\n\nBe kind.\n',
    );
    expect(page).toEqual({
      title: 'Team Member Relations at GitLab',
      body: '## Philosophy\n\nBe kind.\n',
    });
  });

  it('accepts unquoted and single-quoted titles', () => {
    expect(cleanMarkdown('---\ntitle: Expenses\n---\nText').title).toBe('Expenses');
    expect(cleanMarkdown("---\ntitle: 'On-call'\n---\nText").title).toBe('On-call');
  });

  it('removes shortcode tags but keeps their text, and collapses the gaps', () => {
    const page = cleanMarkdown(
      'Intro\n\n{{< note >}}\nKeep receipts.\n{{< /note >}}\n\n\n\n{{% alert color="warning" %}}Careful{{% /alert %}}\n',
    );
    expect(page.body).toBe('Intro\n\nKeep receipts.\n\nCareful\n');
  });

  it('has no title without front matter', () => {
    expect(cleanMarkdown('# Heading\n\nText')).toEqual({
      title: null,
      body: '# Heading\n\nText\n',
    });
  });
});
