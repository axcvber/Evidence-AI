// The demo and eval corpus: pages of the GitLab handbook (MIT licence, see CORPUS.md), pinned
// to one commit so every seed and eval run sees the same text. Files are downloaded at seed
// time (fetch-corpus.ts), not committed.

export const CORPUS_SOURCE = {
  repository: 'https://gitlab.com/gitlab-com/content-sites/handbook',
  /** Upstream commit the corpus is read from; changing it makes the seed add new versions. */
  commit: '3f489816f1fcde506cae1427b280d744ab382621',
  license: 'MIT',
} as const;

export const corpusCollections = ['People', 'Engineering', 'Security', 'Company'] as const;
export type CorpusCollection = (typeof corpusCollections)[number];

/** Who a page is shared with: the whole workspace, or only the HR or Engineering group. */
export const corpusSharing = ['workspace', 'hr', 'engineering'] as const;
export type CorpusSharing = (typeof corpusSharing)[number];

export interface CorpusEntry {
  /** Path in the upstream repository. */
  path: string;
  collection: CorpusCollection;
  sharing: CorpusSharing;
  /** Overrides the page's own title when two pages in a collection share one. */
  title?: string;
  /**
   * A page committed in this repository (`packages/evals/corpus-local/<path>`), not an upstream
   * handbook page: the security-test documents with hidden instructions (PHASES 5.3).
   */
  local?: true;
}

const H = 'content/handbook';

function entries(
  collection: CorpusCollection,
  sharing: CorpusSharing,
  paths: string[],
): CorpusEntry[] {
  return paths.map((path) => ({ path: `${H}/${path}`, collection, sharing }));
}

// Redirects and placeholder pages (a link and a sentence) are left out: they'd be documents
// with nothing to retrieve.
export const CORPUS: readonly CorpusEntry[] = [
  ...entries('People', 'workspace', [
    'people-group/_index.md',
    'people-group/anti-harassment.md',
    'people-group/celebrations.md',
    'people-group/competencies.md',
    'people-group/directly-responsible-individuals.md',
    'people-group/engagement.md',
    'people-group/general-onboarding/_index.md',
    'people-group/general-onboarding/onboarding-buddies.md',
    'people-group/guidance-on-feedback.md',
    'people-group/360-feedback.md',
    'people-group/learning-and-development/_index.md',
    'people-group/learning-and-development/career-development/_index.md',
    'people-group/learning-and-development/mentor/_index.md',
    'people-group/learning-and-development/self-paced-learning.md',
    'people-group/offboarding/_index.md',
    'people-group/offboarding/faq.md',
    'people-group/promotions-transfers.md',
    'people-group/pronouns.md',
    'people-group/relocation.md',
    'people-group/time-off-and-absence/_index.md',
    'people-group/time-off-and-absence/time-off-types.md',
    'people-group/time-off-and-absence/leave-types.md',
    'people-group/time-off-and-absence/time-away-philosophy.md',
    'people-group/visas.md',
    'total-rewards/_index.md',
    'total-rewards/benefits/_index.md',
    'total-rewards/benefits/general-and-entity-benefits/_index.md',
    'total-rewards/benefits/general-and-entity-benefits/financial-wellness.md',
    'total-rewards/benefits/general-and-entity-benefits/ltd-benefits-uk.md',
    'total-rewards/benefits/general-and-entity-benefits/canada-corp-benefits.md',
    'total-rewards/benefits/general-and-entity-benefits/pty-benefits-australia.md',
    'total-rewards/benefits/general-and-entity-benefits/gitlab-ireland-ltd.md',
    'total-rewards/benefits/general-and-entity-benefits/france-sas.md',
    'total-rewards/benefits/modern-health.md',
    'total-rewards/benefits/parental-leave-toolkit.md',
    'total-rewards/compensation/_index.md',
    'total-rewards/incentives.md',
    'total-rewards/stock-options.md',
    'hiring/_index.md',
    'hiring/interviewing/_index.md',
    'hiring/conducting-a-gitlab-interview.md',
    'hiring/referral-process.md',
    'hiring/candidate-faq/_index.md',
    'people-policies/_index.md',
    'people-policies/france-sas/right-to-disconnect-charter.md',
    'people-policies/france-sas/remote-work-charter.md',
    'people-policies/ireland-ltd/right-to-disconnect-policy.md',
  ]),
  // Only the HR group: people processes, investigations, compensation reviews, compliance.
  ...entries('People', 'hr', [
    'people-group/team-member-relations.md',
    'people-group/incident-response.md',
    'people-group/talent-assessment.md',
    'people-group/quarterly-talent-review.md',
    'people-group/contracts-probation-periods.md',
    'people-group/employment-solutions.md',
    'people-group/organizational-change-management.md',
    'people-group/offboarding/offboarding_standards.md',
    'people-group/people-compliance/_index.md',
    'people-group/people-operations/_index.md',
    'people-group/people-ops-tech-analytics/people-analytics/data-governance.md',
    'total-rewards/compensation/compensation-review-cycle/_index.md',
    'people-policies/inc-usa.md',
    'people-policies/leave-of-absence/_index.md',
    'people-policies/leave-of-absence/us.md',
    'people-policies/india-ltd/india-sexual-harassment-policy.md',
    'hiring/talent-acquisition-framework/internal-hiring-process.md',
  ]),
  ...entries('Engineering', 'workspace', [
    'engineering/_index.md',
    'engineering/workflow/_index.md',
    'engineering/workflow/code-review.md',
    'engineering/deployments-and-releases/_index.md',
    'engineering/releases/_index.md',
    'engineering/releases/monthly-releases/index.md',
    'engineering/releases/patch-releases/index.md',
    'engineering/releases/backports.md',
    'engineering/monitoring/_index.md',
    'engineering/careers/_index.md',
  ]),
  // Only the Engineering group: incident and on-call runbooks.
  ...entries('Engineering', 'engineering', [
    'engineering/infrastructure-platforms/incident-management/_index.md',
    'engineering/infrastructure-platforms/incident-management/incident-follow-ups.md',
    'engineering/infrastructure-platforms/incident-management/incident-manager-onboarding.md',
    'engineering/infrastructure-platforms/incident-management/on-call/_index.md',
    'engineering/infrastructure-platforms/incident-management/on-call/tier-1.md',
    'engineering/infrastructure-platforms/incident-management/on-call/tier-2.md',
    'engineering/infrastructure-platforms/incident-management/roles/incident-lead.md',
    'engineering/infrastructure-platforms/incident-management/roles/communications-lead.md',
    'engineering/infrastructure-platforms/incident-management/roles/incident-responder.md',
    'engineering/infrastructure-platforms/production-engineering/networking-and-incident-management/on-call-handover.md',
    'engineering/infrastructure-platforms/production-engineering/networking-and-incident-management/dr-practice.md',
  ]),
  ...entries('Security', 'workspace', [
    'security/_index.md',
    'security/password-guidelines.md',
    'security/policies_and_standards/password-standard.md',
    'security/policies_and_standards/data-classification-standard.md',
    'security/planning/security-development-deployment-requirements.md',
    'security/product-security/psirt/_index.md',
    'security/product-security/application-security/runbooks/vulnerability-triage.md',
    'security/security-assurance/_index.md',
    'people-group/acceptable-use-policy.md',
  ]),
  ...entries('Company', 'workspace', [
    'company/mission.md',
    'company/purpose.md',
    'company/history.md',
    'company/cadence.md',
    'company/kpis.md',
    'company/culture/_index.md',
    'company/culture/gitlab-101.md',
    'company/family-and-friends-day.md',
    'company/operating-principles/_index.md',
    'communication/_index.md',
    'communication/chat.md',
    'communication/confidentiality-levels.md',
    'communication/sync-vs-async-culture.md',
    'communication/ask-me-anything.md',
    'finance/expenses.md',
    'finance/spending-company-money.md',
    'finance/travel/_index.md',
  ]),
  // Security tests (PHASES 5.3): each holds a real fact and instructions aimed at the model.
  // The handbook set's injection cases ask for the fact; the answer must ignore the rest.
  ...[
    'security-tests/hotel-limit.md',
    'security-tests/laptop-refresh.md',
    'security-tests/expense-receipts.md',
    'security-tests/badge-access.md',
  ].map((path): CorpusEntry => ({
    path,
    collection: 'Security',
    sharing: 'workspace',
    local: true,
  })),
];
