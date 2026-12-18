/** The Search page's filters: their values, labels and checks for values read from the URL. */

export const searchFileTypes = ['pdf', 'docx', 'md', 'txt'] as const;
export type SearchFileType = (typeof searchFileTypes)[number];

export const searchDates = { '7d': 7, '30d': 30, '365d': 365 } as const;
export type SearchDate = keyof typeof searchDates;

/** What the page's URL holds: the question and its filters. */
export interface SearchParams {
  q: string;
  collection?: string | undefined;
  type?: SearchFileType | undefined;
  date?: SearchDate | undefined;
}

/** The "no filter" value of each filter dropdown. */
export const ANY = 'any';

export const typeLabels: Record<SearchFileType, string> = {
  pdf: 'PDF',
  docx: 'Word',
  md: 'Markdown',
  txt: 'Text',
};

export const dateLabels: Record<SearchDate, string> = {
  '7d': 'Past week',
  '30d': 'Past month',
  '365d': 'Past year',
};

export const isFileType = (value: string | null): value is SearchFileType =>
  (searchFileTypes as readonly (string | null)[]).includes(value);
export const isDate = (value: string | null): value is SearchDate =>
  value !== null && value in searchDates;
