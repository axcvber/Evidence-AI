import type { DocumentDetail } from '@evidence/shared';

type VersionsOf = Pick<DocumentDetail, 'versions' | 'currentVersionId'>;

/** A search result's link to a passage: `?version=…&passage=…` (the version only with a passage). */
export interface PassageLink {
  passage: number | null;
  version: string | null;
}

export function readPassageLink(get: (name: string) => string | null): PassageLink {
  const raw = get('passage') ?? '';
  const passage = /^\d+$/.test(raw) ? Number(raw) : null;
  return { passage, version: passage === null ? null : get('version') };
}

/** The version whose passages show: the chosen one if the document has it, else the current. */
export function shownVersionId(document: VersionsOf, chosen: string | null): string | null {
  const known = document.versions.some((version) => version.id === chosen);
  return (known ? chosen : null) ?? document.currentVersionId;
}

/** The passage to open at: the link's, but only while its version is the one shown. */
export function focusIndexFor(
  document: VersionsOf,
  shownId: string | null,
  link: PassageLink,
): number | null {
  return link.passage !== null && shownId === (link.version ?? document.currentVersionId)
    ? link.passage
    : null;
}

/** The passages request's version: undefined for the current one (what search uses). */
export function chunksVersion(document: VersionsOf, shownId: string | null): string | undefined {
  return shownId === null || shownId === document.currentVersionId ? undefined : shownId;
}
