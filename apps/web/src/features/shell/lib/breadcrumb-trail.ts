import type { WorkspaceRoutes } from '@evidence/shared';

export interface Crumb {
  label: string;
  href?: string;
}

/** A page whose crumb names a record (a document, run or set) the server looks up. */
export type NamedRecord =
  | { kind: 'document'; id: string }
  | { kind: 'evalRun'; id: string }
  | { kind: 'evalSet'; id: string };

const sections: Record<string, { label: string; href: (w: WorkspaceRoutes) => string }> = {
  ask: { label: 'Ask', href: (w) => w.ASK },
  history: { label: 'History', href: (w) => w.HISTORY },
  search: { label: 'Search', href: (w) => w.SEARCH },
  documents: { label: 'Documents', href: (w) => w.DOCUMENTS },
  evals: { label: 'Evals', href: (w) => w.EVALS },
};

const settingsPages: Record<string, string> = {
  workspace: 'Workspace',
  members: 'Members',
  groups: 'Groups',
  access: 'Access',
  usage: 'Usage',
};

const fallbackNames: Record<NamedRecord['kind'], string> = {
  document: 'Document',
  evalRun: 'Eval run',
  evalSet: 'Eval set',
};

/**
 * The crumbs after the workspace for a path below `/w/[slug]` (its segments), and the record
 * whose name the last crumb shows, if any. The last crumb never links: it is the page itself.
 */
export function breadcrumbTrail(
  routes: WorkspaceRoutes,
  segments: readonly string[],
): { crumbs: Crumb[]; record?: NamedRecord } {
  const [first, second, third] = segments;
  if (first === 'settings') {
    const label = second ? settingsPages[second] : undefined;
    return { crumbs: [{ label: 'Settings' }, ...(label ? [{ label }] : [])] };
  }
  const section = first ? sections[first] : undefined;
  if (!section) return { crumbs: [] };
  const head = { label: section.label, href: section.href(routes) };

  const record = recordOf(first, second, third);
  if (record) return { crumbs: [head, { label: fallbackNames[record.kind] }], record };
  if (first === 'evals' && second === 'compare') {
    return { crumbs: [head, { label: 'Compare runs' }] };
  }
  return { crumbs: [{ label: head.label }] };
}

function recordOf(first?: string, second?: string, third?: string): NamedRecord | undefined {
  if (first === 'documents' && second) return { kind: 'document', id: second };
  if (first === 'evals' && second === 'runs' && third) return { kind: 'evalRun', id: third };
  if (first === 'evals' && second === 'sets' && third) return { kind: 'evalSet', id: third };
  return undefined;
}
