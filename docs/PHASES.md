# Evidence AI – Development Phases

Five phases. Each phase ends with a gate: don't start the next phase until the gate passes. Phases 1–4 run locally (Docker Compose) with CI on every push; deployment to AWS happens in Phase 5.

Each step is sized for one Claude Code session. Tick steps as they are done.

---

## Phase 1 – Foundation

**Goal:** complete, tested authentication and role-based access on a secure multi-tenant skeleton, usable in the browser and running locally.

- [x] **1.1 Monorepo.** Turborepo + pnpm with `apps/web`, `apps/api`, `apps/worker`, `packages/db`, `packages/shared`, `packages/ai`, `packages/evals`. Shared tsconfig (strict), ESLint/Prettier or Biome, Vitest config.
- [x] **1.2 Local infrastructure.** Docker Compose: Postgres with pgvector, Redis, MinIO, Langfuse. `.env.example` and env validation with Zod in each app.
- [x] **1.3 Database core.** Drizzle schema for `tenants`, `users`, `memberships` (role), `groups`, `group_members`, `audit_log`. Migrations. RLS policies on tenant tables using `app.tenant_id`.
- [x] **1.4 Tenant context.** NestJS middleware/interceptor that opens a transaction and sets `app.tenant_id` per request; helper for workers to do the same per job. Integration test: tenant A cannot read tenant B rows even with a raw query that omits `WHERE tenant_id`.
- [x] **1.5 Auth.** Better Auth with the organizations plugin; sign up, sign in, create workspace, invite by email, accept invite. Session shared between web and API.
- [x] **1.6 Roles.** `@Roles()` decorator + guard for owner/admin/editor/viewer. Tests for each role boundary.
- [x] **1.7 Sessions on Redis.** Better Auth `secondaryStorage` on Redis with a copy of each session in Postgres; rate limits in Redis (shared by all instances) with stricter rules for sign-in, sign-up and password reset; `cookieCache` off so revocation is immediate. Readiness endpoint checking Postgres and Redis. Tests: a session created on one API instance works on another, sign-out on one is enforced on the other, rate limits count across instances, an unreachable Redis fails closed.
- [x] **1.8 API contracts and web foundation.** One Zod contract per endpoint in `packages/shared` (method, path, params, query, body, response) used by Nest (route, validation, Swagger) and by the web's typed client. Error shape `{ statusCode, code, message, details?, requestId }`, request IDs, cursor pagination, Better Auth endpoints in the API docs. Web: shadcn/ui, TanStack Query, `src/lib/api` typed client (server + browser variants through the same-origin proxy), `src/features/<domain>` structure, app shell with workspace switcher and account menu. Role-aware UI, mock pages for Ask, Search, Documents and Evals, and an Access page whose actions call dev-only mock endpoints protected by real `@Roles`. Dev seed with owner, admin, editor and viewer users.
- [x] **1.9 Account lifecycle and social sign-in.** Forgot/reset password, change password, change email (verified), resend verification, edit profile, list and revoke sessions, delete account (confirmed by email, blocked while sole owner of a workspace); Google and GitHub sign-in with safe account linking. Pages for each flow; tests for each flow and its abuse cases.
- [x] **1.10 Workspace administration.** Members (list, change role, remove, leave), invitations (list, resend, cancel, reject, invitations for me), workspace settings (rename, delete by owner), last-owner protection and ownership transfer; groups as a Nest resource on the 1.8 contracts. Pages under workspace settings; tests for every endpoint and role.
- [x] **1.11 End-to-end tests.** Playwright with an email outbox (dev/test only): sign-up to accept invite, password reset, change email, session revocation, and what each seeded role can see and do.
- [x] **1.12 CI.** GitHub Actions: install, lint, typecheck, unit + integration tests and end-to-end tests, with Postgres and Redis started from the project's Docker Compose file (same roles and init script as locally).

**Gate:** locally, every account flow works and each of the four seeded roles can be signed into to see what it can and cannot do; isolation, role and end-to-end tests pass in CI.

---

## Phase 2 – Ingestion

**Goal:** documents go from upload to searchable chunks reliably.

- [x] **2.1 Schema.** `collections`, `documents`, `document_versions`, `document_acl`, `chunks` (text, `embedding vector`, `tsv tsvector`, page, heading_path, char offsets, `allowed_principals text[]`). Indexes: HNSW on embedding, GIN on tsv, GIN on allowed_principals. RLS on all.
- [x] **2.2 Upload.** Presigned S3 upload from the web app; API creates the document with status `queued` and enqueues an ingestion job. Supported: PDF, DOCX, MD, TXT; size and type limits.
- [x] **2.3 Parsing.** Worker extracts text with structure (pages, headings) using unpdf and mammoth. Clear errors for empty or scanned PDFs.
- [x] **2.4 Chunking.** Structure-aware chunker (split by heading/paragraph, ~400–800 tokens, small overlap), keeping page, heading path and offsets. Unit tests with fixture documents. Chunk size configurable for later experiments.
- [x] **2.5 Embedding.** `packages/ai` embedding interface (OpenAI implementation), batching, retries with backoff, cost tracking. Worker writes chunks, embeddings, tsv and ACL copy in one transaction, then sets status `ready`.
- [x] **2.6 Job reliability and deduplication.** BullMQ retries, dead-letter queue, idempotent jobs (re-running a job doesn't duplicate chunks), progress events. SHA-256 `content_hash` on uploads: an identical file in the workspace is rejected with a link to the existing document (only when the uploader can read it, so restricted documents are never revealed). New versions reuse the embeddings of chunks whose `text_hash` and heading path match an earlier version (the embedded input is the heading path plus the text) and embed only the rest. A sweep re-enqueues versions left `queued` (the API enqueues after commit, so a failed enqueue leaves the version queued).
- [x] **2.7 Documents UI.** Collections, upload dropzone with sharing choice (workspace or groups), live status cards (Queued → Parsing → Embedding → Ready / Failed with reason and Retry), document detail page with versions and chunk list.
- [x] **2.8 Versions.** Re-upload creates a new version; old version chunks are excluded from search but kept.
- [x] **2.9 Corpus + seed.** Pick a public corpus (~50–200 documents); seed script creates a demo workspace with users Admin, HR, Engineering, and some HR-only documents.

**Gate:** the demo corpus indexes cleanly with no failed jobs; re-running ingestion is idempotent.

---

## Phase 3 – Search and chat

**Goal:** fast, cited answers that never leak restricted content.

- [x] **3.1 Hybrid retrieval.** One SQL query: vector similarity + full-text rank, both filtered by tenant, `ready` status, current version and `allowed_principals && user_principals`; merged with Reciprocal Rank Fusion. Returns top 30–50 candidates.
- [x] **3.2 Search page.** Results with highlighted snippets, filters (collection, type, date), click to open the document at the page.
- [x] **3.3 Reranking.** Cohere Rerank on candidates, keep top 6–10. Behind an interface so it can be toggled for experiments.
- [x] **3.4 Provider registry.** AI SDK Core registry with OpenAI, Google and xAI (Anthropic dropped: no API key available); workspace setting for the chat model; fallback to a second provider on errors; per-call usage logging to `usage_events` and Langfuse (Langfuse traces for embeddings too: `meteredCall` in `packages/ai` already records `usage_events`).
- [x] **3.5 Answer generation.** Query rewriting for follow-ups; prompt with numbered sources; streaming via AI SDK; "not found" behaviour when retrieval is weak.
- [x] **3.6 Citation verification.** Parse citation numbers, check each exists and that its chunk supports the sentence (LLM check, batched); store `citations` with `supported` flag.
- [x] **3.7 Ask page.** `useChat` streaming UI, citation chips, side panel showing the source page with the passage highlighted, unsupported-claim flag, feedback (thumbs + reason), conversation history page.
- [x] **3.8 Rate limits, cost limits and caching.** Per-user and per-workspace rate limits in Redis; monthly cost limit per workspace (`monthly_cost_limit_usd`) checked before every LLM and embedding call, computed from `usage_events`, with a clear error when exceeded (in place since 2.5 via `meteredCall`; concurrent calls can each pass the check, so it is soft by the calls in flight; decide whether to reserve budget before the call); cache embeddings of repeated queries. Built: usage limits (monthly spend) are env vars, the same for every workspace (`MONTHLY_USAGE_LIMIT_USD`) and every member (`MEMBER_MONTHLY_USAGE_LIMIT_USD`), replacing `monthly_cost_limit_usd`; calls reserve their estimate in `cost_reservations` under a per-workspace lock, so the limits are exact; rate limits are env vars too, on in production only; query embeddings are cached per workspace.

**Gate:** every answer in a 30-question manual check has citations that open the right passage; p95 time to first token is measured and shown.

---

## Phase 4 – Access control and evals

**Goal:** provable security and measurable quality.

- [x] **4.1 Sharing.** Per-document sharing to groups and users; sharing change enqueues ACL re-index; document hidden from search until it finishes. Built: `PUT /documents/:id/sharing` (editor+, `documents.share`, readable documents only), sharing to groups and people at upload too, the caller must keep access (`SHARING_EXCLUDES_YOU`); the `document-acl` queue and worker copy the ACL onto every version's chunks under the document row lock (which ingestion now takes too); a sweep re-queues sharing changes pending over 2 minutes (`stale_acl_pending_documents`, migration 0013). Audit entries come with 4.2.
- [x] **4.2 Audit log.** Planned as an access review (admin page of who can see which documents, "view as user" search check, audit entries for sharing and role changes); trimmed to keep the app simple. Built: audit entries for document sharing changes and group membership changes, written in the change's transaction; `GET /audit-log` (admin+, `audit.view`) shown on the Access settings page. Dropped: the admin read path over all documents, "view as", and auditing Better Auth membership/role changes (a `memberships` trigger can add the latter later). 4.3's leakage tests are the proof that permissions hold.
- [x] **4.3 Leakage test suite.** Automated tests where users ask about documents they can't access, through search and chat; assert zero restricted chunks retrieved or cited. Runs in CI. Built: `apps/api/test/leakage.int.test.ts` (every role × group-only, user-only, pending, old-version, unfinished-version and other-workspace passages; canaries checked in responses, reranker input and model prompts; positive controls; access changes mid-conversation); each permission predicate was removed once to check the suite fails.
- [x] **4.4 Eval schema and dataset.** `eval_sets`, `eval_cases` (question, expected chunk IDs, reference answer, type: factual, multi-hop, follow-up, unanswerable, restricted), `eval_runs`, `eval_results`. Build 150–300 cases over the demo corpus; import/export as JSON. Built: migration 0014 (four tenant tables with RLS); evidence is a document title + verbatim quote instead of chunk IDs (they change with re-indexing and chunk size); `packages/evals/datasets/handbook.json` with 190 hand-written cases (121 factual, 19 multi-hop, 20 follow-up, 15 unanswerable, 15 restricted; 39 smoke), checked against the corpus by `validate:dataset`; import/export/list/delete endpoints (admin+); `pnpm db:seed` imports the set.
- [x] **4.5 Eval runner.** `packages/evals` CLI and worker job: recall@k, MRR/nDCG, faithfulness, citation precision, answer correctness (LLM judge), abstention rate, leakage, latency and cost. Config per run (chunk size, hybrid on/off, rerank on/off, model). Built: the chat pipeline moved into `packages/ai/src/pipeline` (`retrievePassages`, `answerQuestion`), used by the API and the runner; `hybridSearch` modes (hybrid, vector, keyword); `runEval` in `packages/evals` (metrics, LLM judge, resumable, stops at the usage limit), the `eval-runs` worker job, `POST /eval-sets/:id/runs`, `GET /eval-runs[/:id[/results]]` and `pnpm eval` (in-process, exits 1 on leakage). Chunk size and embedding model are recorded per run (index info), not switched: 4.7 indexes separate workspaces. First real smoke run (39 cases, gpt-6.2-sol, hybrid + Cohere rerank, 2026-12-08): recall@10 96.8%, MRR 0.898, faithfulness 78.0%, citation precision 94.2%, correctness 82.3%, abstention 100%, leakage 0, p95 16.9 s, $0.32.
- [x] **4.6 Evals UI.** Datasets, runs list with metric trends, run detail (per-question retrieved vs expected chunks, judge reasoning), compare two runs (improved and regressed questions). Built: Runs tab (SVG metric trends per set with setup changes and leaks marked, runs table with live progress, start-run dialog with a cost hint and rerank pacing, pick two to compare), Datasets tab (import/export JSON, delete), set cases page, run detail (expected evidence found at rank N or not retrieved, retrieved passages, answer, reference, judge reasoning, filters by type and outcome), compare page (setup diff, metric deltas, improved/regressed/same cases via `compareCase`); `GET /eval-runs/compare`, `DELETE /eval-runs/:id`; eval dev-mocks removed. Reading real results here found a 3.6 bug: citations written straight after the full stop (`weeks.[2]`, GPT-6.2 Sol's habit) were lost, because the sentence segmenter split inside the marker, so those sentences went unchecked on the Ask page and scored 0 faithfulness; `parseCitations` now segments with markers blanked. Smoke run after the fix (2026-12-08): faithfulness 93.0% (was 78.0%), citation precision 97.3% (was 94.2%), other metrics unchanged.
- [ ] **4.7 Experiments.** Run and record: vector-only vs hybrid, rerank on/off, chunk sizes, two embedding models, two LLM providers. Save the results table for the README. Skipped for now (2026-12-09): it would use up the Cohere trial key's monthly calls and pay for a second embedding index. An accuracy pass on the smoke set came instead: the judge no longer counts correct detail beyond the reference as an error (on the same answers, correctness 82.3% → 91.9%); the answer prompt keeps yes/no inside the cited sentence, and keeps conditions about the very thing asked without merging rules that cover different things, and adds no advice the sources don't give; the embedding and rerank input now lead with the document title (`passageInput`; `pnpm reembed` re-embedded the demo in place). One wrong reference fixed (#124 merged the user-account rule into the service-account one). Smoke run after all of it (run c4b63560): recall@10 100% (was 96.8%), MRR 0.914 (0.898), correctness 93.5% (82.3%), faithfulness 98.4% (93.0%), citation precision 97.6% (97.3%), abstention 100%, leakage 0, $0.34. Smoke runs vary by a case or two between runs (one case is 2.6 points).
- [ ] **4.8 CI quality gate.** Smoke eval set (30–50 cases) on every PR; fail on drops beyond thresholds or any leakage.
- [ ] **4.9 Feedback to evals.** Promote a downvoted answer into the eval set from the UI.

**Gate:** leakage is 0 in CI; a baseline eval run and at least three experiments are recorded.

---

## Phase 5 – Production polish and launch

**Goal:** a product a recruiter can try in one click, and a story you can tell.

- [ ] **5.1 AWS baseline and deploy.** Terraform: VPC, ECR, ECS Fargate cluster and services (web, api, worker), RDS Postgres with pgvector, ElastiCache Redis, S3, ALB, CloudFront (routing `/api/*` to the API), Secrets Manager, Resend sending domain. Document bucket: CORS allowing PUT from the web origin (presigned uploads) and a lifecycle rule expiring uploads under `tenants/*/uploads/` that never became a document version. Bootstrap of the database roles (`evidence_owner`, `evidence_app`, `evidence_auth`) and the `vector` extension on RDS (migrations run as `evidence_owner`, which cannot create extensions). GitHub OIDC role. Deploy workflow on push to `main` with migrations as a release step.
- [ ] **5.2 Observability.** Sentry in web/API/worker, OpenTelemetry traces, Langfuse dashboards; structured logs.
- [ ] **5.3 Usage page.** Questions, tokens, cost, p95 latency, top unanswered questions per workspace; spend against the monthly usage limits (read-only: they are deploy config, `MONTHLY_USAGE_LIMIT_USD` / `MEMBER_MONTHLY_USAGE_LIMIT_USD`, never changeable from the app) and a warning at 80% of them.
- [ ] **5.4 Hardening.** Security headers, CSRF, input limits, file scanning limits, backup and restore check for RDS, load test of the chat endpoint (record p50/p95).
  - **Content-Security-Policy** on the web app (nonce-based scripts, no `unsafe-inline`/`unsafe-eval`, `connect-src` limited to the app's own origin and the document bucket (browsers PUT uploads to it directly), `frame-ancestors 'none'`), tested so a CSP violation fails e2e. Reason: `get-session` returns the session token to JavaScript (Better Auth's default); the token can't be used without the cookie signature, but XSS would run inside the user's session, so XSS defence is the real protection.
  - **Edge rate limiting** with AWS WAF rate-based rules on CloudFront/ALB, keyed by client IP: one rule for `/api/auth/get-session` and a general one for `/api/*`. Reason: `get-session` is exempt from Better Auth's own limiter (Server Components call it for every visitor from one server address), so without an edge limit it can be called without limit; each call costs a Redis read and a membership query.
- [ ] **5.5 Public demo.** One-click demo login into the seeded workspace (read-only for destructive actions), nightly reset job.
- [ ] **5.6 Client demo workspaces.** A separate, pre-seeded workspace per client, issued and revoked from the command line (no UI), so clients never see each other's chats, uploads or budget.
  - **Issue:** `pnpm demo:issue --client "<name>" [--days 30]` creates workspace "<name> demo" from the demo template: the same collections, groups and documents with their sharing, copied with their files (S3 copy), chunks and embeddings, so issuing costs no AI spend and the documents are searchable at once. The copy reads the template and writes the new workspace in their own tenant transactions (never cross-tenant SQL). It creates three persona accounts (admin in no group, HR, Engineering) with generated passwords, printed once and never stored in plain text, and optionally invites the client's own email as an extra viewer.
  - **Pre-seeded chats:** a reviewed set of template conversations (questions, cited answers, citation verdicts, kept as fixtures in the repo and captured once from real runs) is copied into each persona's private history, with sources remapped to the copied chunks, so clients open History to finished examples and see "not found" for the other team's documents.
  - **Expiry and revoke:** the workspace records its expiry; a nightly job deletes expired client workspaces with their files, and `pnpm demo:revoke --client "<name>"` deletes one at once. `pnpm demo:list` shows clients, expiry and this month's spend.
  - **Limits:** each client workspace gets the env usage limits (`MONTHLY_USAGE_LIMIT_USD` per workspace, `MEMBER_MONTHLY_USAGE_LIMIT_USD` per persona) and rate limits like any workspace, so the worst case is the number of active clients × the workspace limit: keep that under the provider's spending cap. Personas are viewers or editors without delete rights.
  - **Tests:** client A can't read B's documents, chats or usage; copied passages are searchable without an embedding call; seeded chats open with working citation chips; revoke removes the workspace, its files and its accounts; issuing twice for one client is refused.
- [ ] **5.7 Landing page.** Value proposition, demo video, eval results table, architecture image, "Try the demo".
- [ ] **5.8 Excalidraw diagrams.** System architecture, ingestion pipeline, query pipeline, permission check, data model, eval loop, AWS deployment. Store `.excalidraw` sources and exported SVGs in `docs/diagrams/`.
- [ ] **5.9 README as a case study.** Problem, architecture, security model, eval results and experiments, tradeoffs, what failed, what's next; links to demo and video.
- [ ] **5.10 Demo video and write-up.** 2–3 minute walkthrough; one technical blog post (for example, "How hybrid search and reranking moved recall@10 from X to Y").

**Gate:** public demo is live, README is complete, video is published.
