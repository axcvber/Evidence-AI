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

Redirect and placeholder pages are left out. To move to a newer commit, change `commit` in the
manifest and run the seed again: changed pages become new versions, and unchanged chunks reuse
their embeddings.
