import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { cleanMarkdown } from './clean-markdown.js';
import { CORPUS, CORPUS_SOURCE, CorpusEntry } from './manifest.js';

export interface CorpusFile {
  entry: CorpusEntry;
  /** e.g. `team-member-relations.md`; an `_index.md` is named after its folder. */
  fileName: string;
  title: string;
  /** Cleaned Markdown. */
  body: string;
}

export interface FetchCorpusOptions {
  /** Downloads are kept here, per commit, and never fetched twice. */
  cacheDir: string;
  entries?: readonly CorpusEntry[];
  concurrency?: number;
  fetch?: typeof fetch;
  onProgress?: (done: number, total: number) => void;
}

const ATTEMPTS = 3;

function rawUrl(path: string): string {
  return `${CORPUS_SOURCE.repository}/-/raw/${CORPUS_SOURCE.commit}/${path}`;
}

/** `people-group/offboarding/_index.md` → `offboarding.md`; `releases/patch-releases/index.md` → `patch-releases.md`. */
export function corpusFileName(path: string): string {
  const name = basename(path);
  return name === '_index.md' || name === 'index.md' ? `${basename(dirname(path))}.md` : name;
}

async function download(path: string, fetchFn: typeof fetch): Promise<string> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    try {
      const response = await fetchFn(rawUrl(path));
      if (response.ok) return await response.text();
      // A missing page won't appear on retry.
      if (response.status === 404) throw new Error(`Not found upstream: ${path}`);
      lastError = new Error(`HTTP ${String(response.status)} for ${path}`);
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('Not found')) throw error;
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
  }
  throw lastError instanceof Error ? lastError : new Error(`Could not download ${path}`);
}

/** Pages committed in this repository (`local` entries), next to `src` and `dist`. */
const LOCAL_DIR = new URL('../../corpus-local/', import.meta.url);

/** The raw page, from the cache or downloaded into it (written atomically). */
async function rawPage(path: string, options: FetchCorpusOptions): Promise<string> {
  const file = join(options.cacheDir, CORPUS_SOURCE.commit, path);
  try {
    return await readFile(file, 'utf8');
  } catch {
    const text = await download(path, options.fetch ?? fetch);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(`${file}.tmp`, text);
    await rename(`${file}.tmp`, file);
    return text;
  }
}

/** Downloads (or reads from the cache) and cleans every corpus page, in manifest order. */
export async function fetchCorpus(options: FetchCorpusOptions): Promise<CorpusFile[]> {
  const entries = options.entries ?? CORPUS;
  const results: CorpusFile[] = new Array<CorpusFile>(entries.length);
  let next = 0;
  let done = 0;
  async function worker(): Promise<void> {
    while (next < entries.length) {
      const index = next++;
      const entry = entries[index];
      if (!entry) continue;
      const raw = entry.local
        ? await readFile(new URL(entry.path, LOCAL_DIR), 'utf8')
        : await rawPage(entry.path, options);
      const page = cleanMarkdown(raw);
      const fileName = corpusFileName(entry.path);
      results[index] = {
        entry,
        fileName,
        title: entry.title ?? page.title ?? fileName.replace(/\.md$/, ''),
        body: page.body,
      };
      options.onProgress?.(++done, entries.length);
    }
  }
  await Promise.all(Array.from({ length: options.concurrency ?? 4 }, () => worker()));
  return results;
}
