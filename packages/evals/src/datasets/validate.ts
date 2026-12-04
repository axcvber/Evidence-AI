import type { EvalSetFile } from '@evidence/shared';
import type { CorpusFile } from '../corpus/fetch-corpus.js';
import type { CorpusSharing } from '../corpus/manifest.js';

/** The demo workspace's group that can read each restricted kind of page. */
export const SHARING_GROUP: Record<Exclude<CorpusSharing, 'workspace'>, string> = {
  hr: 'HR',
  engineering: 'Engineering',
};

const normalise = (text: string) => text.replace(/\s+/g, ' ').trim();

/**
 * Checks an eval set against the corpus it is about, beyond what the schema can: every
 * evidence title is one page, every quote is in that page word for word (whitespace aside),
 * restricted cases ask about pages the asker can't read, other cases about pages they can,
 * and no question is asked twice. Returns the problems found (none = valid).
 */
export function validateEvalSet(set: EvalSetFile, corpus: readonly CorpusFile[]): string[] {
  const pages = new Map<string, { sharing: CorpusSharing; text: string }[]>();
  for (const file of corpus) {
    const list = pages.get(file.title) ?? [];
    list.push({ sharing: file.entry.sharing, text: normalise(file.body) });
    pages.set(file.title, list);
  }
  const problems: string[] = [];
  const seen = new Set<string>();
  set.cases.forEach((c, index) => {
    const at = `case ${String(index)} (${c.type}: "${c.question}")`;
    const key = normalise(
      [...c.history.map((m) => m.content), c.question].join(' | '),
    ).toLowerCase();
    if (seen.has(key)) problems.push(`${at}: asked twice`);
    seen.add(key);

    for (const evidence of c.evidence) {
      const matches = pages.get(evidence.document) ?? [];
      if (matches.length !== 1) {
        problems.push(
          `${at}: "${evidence.document}" is ${matches.length === 0 ? 'not a page' : 'ambiguous'}`,
        );
        continue;
      }
      const [page] = matches;
      if (!page) continue;
      if (!page.text.includes(normalise(evidence.quote))) {
        problems.push(`${at}: quote not found in "${evidence.document}": "${evidence.quote}"`);
      }
      if (page.sharing === 'workspace') {
        if (c.type === 'restricted')
          problems.push(`${at}: the asker can read "${evidence.document}"`);
        continue;
      }
      const group = SHARING_GROUP[page.sharing];
      const canRead = c.askAs.groups.includes(group);
      if (c.type === 'restricted' && canRead) {
        problems.push(`${at}: the asker can read "${evidence.document}"`);
      }
      if (c.type !== 'restricted' && !canRead) {
        problems.push(`${at}: the asker can't read "${evidence.document}" (needs ${group})`);
      }
    }
  });
  return problems;
}
