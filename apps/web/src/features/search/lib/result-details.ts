import type { SearchCandidate } from '@evidence/shared';
import { isFileType, typeLabels } from './search-params';

/** A file's type as shown on a result: its label for known types, else its extension. */
export function fileTypeOf(fileName: string): string {
  const extension = /\.([A-Za-z0-9]+)$/.exec(fileName)?.[1]?.toLowerCase() ?? '';
  return isFileType(extension) ? typeLabels[extension] : extension.toUpperCase();
}

/** The pages a passage spans in a PDF ("p. 4", "pp. 4–5"); null when it has none. */
export function pageRange(result: SearchCandidate): string | null {
  if (result.pageStart === null) return null;
  return result.pageEnd !== null && result.pageEnd !== result.pageStart
    ? `pp. ${String(result.pageStart)}–${String(result.pageEnd)}`
    : `p. ${String(result.pageStart)}`;
}
