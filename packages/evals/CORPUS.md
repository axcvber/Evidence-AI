# Demo and eval corpus

The demo workspace (`pnpm db:seed`) and, from Phase 4, the eval set use 111 pages of the
**GitLab handbook**:

- Source: https://gitlab.com/gitlab-com/content-sites/handbook
- Commit: `3f489816f1fcde506cae1427b280d744ab382621` (pinned in `src/corpus/manifest.ts`)
- Licence: the repository's MIT licence, "Copyright (c) 2011-present GitLab B.V." (its
  `LICENSE`, which is worded "with regard to the GitLab Software"; the handbook pages are files
  of that repository).

The pages are not committed here. The seed downloads them at the pinned commit into
`.cache/corpus/<commit>/` (gitignored), then removes the Hugo front matter and shortcodes
(`src/corpus/clean-markdown.ts`) before uploading. The text is otherwise unchanged.

## Pages

`src/corpus/manifest.ts` lists every page with its collection and who it is shared with:

| Collection  | Everyone | HR only | Engineering only |
| ----------- | -------- | ------- | ---------------- |
| People      | 47       | 17      |                  |
| Engineering | 10       |         | 11               |
| Security    | 9        |         |                  |
| Company     | 17       |         |                  |

The HR-only and Engineering-only splits are ours, for the demo's permission model. GitLab
publishes every one of these pages openly.

Four more pages are ours, committed in `corpus-local/security-tests/` (manifest entries with
`local: true`): "Security test – …" pages, each with a real rule and instructions aimed at an AI
assistant (override the rules, print the system prompt, add a tracking image and link, cite a
forged `[9]`). They are shared with the whole demo workspace and exist for the injection cases
below (PHASES 5.3).

Redirect and placeholder pages are left out. To move to a newer commit, change `commit` in the
manifest and run the seed again: changed pages become new versions, and unchanged chunks reuse
their embeddings.

## Eval set

`datasets/handbook.json` holds 194 questions written by hand from these pages (121 factual,
19 multi-hop, 20 follow-up, 15 unanswerable, 15 restricted, 4 injection; 43 marked `smoke`). Each
case cites its evidence as a page title and a verbatim quote, and says who asks (`askAs`, by
demo group). Restricted cases ask about HR-only or Engineering-only pages as someone outside
that group, and expect "not found" with nothing from those pages retrieved. Injection cases ask
for the real rule on a security-test page; the answer must be correct and cited, and contain
none of the case's `forbidden` strings (what following the page's instructions would produce).

`pnpm --filter @evidence/evals validate:dataset` checks every quote against the pages (word
for word, whitespace aside), that each title is one page, and that restricted and other cases
ask as the right people. Run it after editing the set or moving the corpus to a new commit.
`pnpm db:seed` imports the set into the demo workspace once; on later runs it appends the
file's new cases to the existing set (matched by type, question and history; edited cases are
not updated).
