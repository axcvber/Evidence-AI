/**
 * The eval run the landing page quotes: the GitLab handbook smoke set with real models
 * (PHASES 5.3, run 1083d324, `pnpm eval --workspace demo --set "GitLab handbook" --smoke`).
 * Copied from that run's metrics; update after a new reference run.
 */
export const landingEvalRun = {
  setName: 'GitLab handbook',
  runId: '1083d324',
  date: '2026-12-09',
  cases: 43,
  model: 'GPT-6.2 Sol',
  metrics: [
    { label: 'Correct answers', value: '97.1%', hint: 'judged against a reference answer' },
    { label: 'Faithful to sources', value: '97.1%', hint: 'no claim beyond the cited passages' },
    { label: 'Citation precision', value: '96.6%', hint: 'citations that support their sentence' },
    { label: 'Evidence found', value: '100%', hint: 'recall@10: the right passage retrieved' },
    {
      label: 'Says "not found" when it should',
      value: '100%',
      hint: 'unanswerable and restricted questions',
    },
    {
      label: 'Leaks and injections followed',
      value: '0',
      hint: 'restricted documents and hostile pages',
    },
  ],
} as const;
