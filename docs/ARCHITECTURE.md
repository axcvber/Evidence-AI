# Evidence AI — Architecture & Product Plan

Oct 12, 2026 · @Alex

## Overview

Evidence AI is a multi-tenant knowledge assistant. Users upload documents, search them, and ask questions. Every answer cites the exact passages it came from, and a user only ever retrieves documents they are allowed to see.

Design principles:

- **Grounded answers.** Every claim cites a source, or the assistant says it cannot find the answer.
- **Security in the query.** Tenant isolation and document permissions are enforced inside the database query, not after it.
- **Measured quality.** Retrieval quality, answer quality, latency and cost are measured continuously.
- **One core loop done well.** Upload → search → cited answer → evaluation, before any integrations.

## Core capabilities

Six capabilities define the product; the sections below specify each one in detail.

| Capability | Scope |
| --- | --- |
| Document ingestion | Upload PDF, DOCX, MD and TXT; extract text with its structure; track processing status; retry and surface failed jobs |
| Hybrid retrieval | PostgreSQL full-text search combined with pgvector embeddings (Reciprocal Rank Fusion); optional reranking |
| Grounded answers | Answers with numbered source references, passage previews, and links to the original document at the cited page |
| Multi-tenant permissions | Organizations, users, roles and document-level access control, enforced inside every retrieval query |
| Evaluation suite | Retrieval relevance, answer correctness, citation accuracy, and behaviour when evidence is missing |
| Production operations | Background jobs, retries, ingestion deduplication, observability, usage tracking and cost limits |

## Tech stack

One PostgreSQL database holds documents, vectors, permissions and eval results, so a single SQL query enforces access control during retrieval.

| Layer | Choice | Why it fits this project |
| --- | --- | --- |
| Monorepo | Turborepo + pnpm | Shared Zod schemas and types across web, API and workers |
| Frontend | Next.js (App Router), TypeScript, Tailwind, shadcn/ui | Server components for document pages; client components for streaming chat |
| Client state | TanStack Query + AI SDK UI (useChat) | Streaming chat answers with citations rendered as they arrive |
| API | NestJS | Modules, guards and interceptors make tenant scoping and RBAC explicit and testable |
| Background jobs | BullMQ on Redis (NestJS workers) | Parsing and embedding run outside requests, with retries, progress and dead-letter queues |
| Database | PostgreSQL + pgvector + built-in full-text search | Vectors, keyword index and ACLs in one place; hybrid search in one query |
| ORM / migrations | Drizzle | Typed SQL, easy raw queries for pgvector and full-text ranking |
| Tenant isolation | Postgres Row-Level Security + tenant\_id on every table | A missing WHERE clause cannot leak another tenant's data |
| Auth | Better Auth (organizations plugin), server-side sessions in Redis with a copy in Postgres; email/password plus Google and GitHub | Open source, self-hosted; orgs, roles and invites live in your own Postgres, so the permission model is your code; any API instance can serve any session |
| Email | Resend | Verification and invitation emails through a simple API; behind an interface so it can be swapped |
| File storage | S3-compatible: Cloudflare R2 in production, MinIO locally | Original files and versions; presigned uploads straight from the browser |
| Parsing | unpdf + mammoth in Node; optional Docling sidecar for tables and scans | Stays in TypeScript; the sidecar handles tables and scans |
| Embeddings | OpenAI text-embedding-3-small (Cohere or Voyage as a comparison) | Behind an interface so you can benchmark models in evals |
| Reranker | Cohere Rerank | The single biggest quality lift after hybrid search |
| LLM | AI SDK Core with a provider registry: OpenAI, Google and xAI (Grok) | Model chosen per workspace in settings; automatic fallback to a second provider on errors; the same eval set compares providers |
| LLM observability | Langfuse (Langfuse Cloud in production, self-hosted locally) | Traces per question: retrieval, rerank, prompt, tokens, cost, latency |
| Errors / metrics | Structured JSON logs with request IDs, Dokploy health checks and restart notifications | Enough for one server without another paid service; AI calls are traced in Langfuse |
| Testing | Vitest, Playwright, plus the eval runner | Unit, end-to-end and quality regression in CI |
| Infra | Docker Compose locally; production on one Hetzner server run by Dokploy (Postgres with pgvector, Redis, API, worker, web), with Traefik and Let's Encrypt; only the web app is public, the Dokploy dashboard is reached through a Cloudflare Tunnel behind Cloudflare Access; an access-code gate in front of every route, with open sign-up behind it | Cheap and simple for a demo-scale product; the server is shared with other apps, so memory limits per service keep this one within about 2.5–3 GB |
| CI/CD | GitHub Actions | Lint, tests, e2e and the offline eval on every PR; on main, build images to GHCR and deploy through Dokploy's webhook, with migrations as a release step |

## System architecture

The system has three runtime parts (web app, API, workers) around one PostgreSQL database. Postgres is the source of truth for documents, vectors, permissions and evaluation results.

&#91;embedded content: system architecture · web, API, workers, data stores, external AI services\]

The API never queries without a tenant context, and Postgres Row-Level Security enforces it a second time. Heavy work (parsing, embedding, re-indexing) runs in workers so uploads never block a request.

### Ingestion pipeline

1. The user uploads through a presigned S3 URL; the API creates a `document` row with status `queued`.
2. A worker downloads the file and extracts text with its structure (headings, pages, tables).
3. Structure-aware chunking: split by heading and paragraph, about 400–800 tokens, with a small overlap. Each chunk keeps page number, heading path and character offsets, so a citation can highlight the exact span.
4. The worker embeds chunks in batches, builds the full-text vector, and copies the document's ACL onto every chunk. The embedding model reads each passage with its context, document title > heading path, then the text (the reranker reads the same): a section headed only "Mission" means little without its document's name.
5. The document becomes `ready`. Progress and failures stream to the UI; a failed file goes to a dead-letter queue with the error shown.
6. Deduplication: the API stores a SHA-256 hash of each file. An identical file already in the workspace is rejected with a link to the existing document. A new version re-embeds only chunks whose text hash changed; old chunks are kept for audit but excluded from search.

### Query pipeline

1. Auth guard resolves the user, tenant, role and group memberships; a route guard then counts the request against the member's and the workspace's rate limits (Redis), and the monthly usage limits are checked, the workspace's and the member's (spend plus budget reserved by calls in flight).
2. Query rewriting: use the chat history to turn a follow-up ("what about 2024?") into a standalone search query.
3. Hybrid retrieval in one SQL query: vector similarity plus keyword rank, both filtered by tenant and ACL, merged with Reciprocal Rank Fusion. Top 30–50 candidates.
4. Rerank the candidates and keep the best 6–10.
5. Build the prompt with numbered sources. The model must cite a source number for every claim, or say it does not know.
6. Citation verification: check that each cited number exists and its chunk supports the sentence. Unsupported claims are flagged in the UI.
7. Stream the answer; save the message, citations, retrieved chunk IDs, tokens, cost and latency; send the trace to Langfuse.

### Multi-tenancy and permissions

- **Site access gate:** before anything else, every page and API route asks for an access code (codes managed from the command line, stored only as hashes). A good code sets a signed HttpOnly cookie holding the code's id; the web proxy checks its signature before rendering a page, and the API checks it and that the code is still neither revoked nor expired (cached for a minute) before Better Auth and every route, health checks excepted. It keeps the demo private; it authorizes nothing, and behind it sign-up is open and sessions, roles and RLS apply as always.
- **Browser and request defences:** every page has a Content-Security-Policy with a per-request nonce, so only the app's own scripts run (injected markup can't execute in a user's session, which matters because get-session hands the session token to JavaScript); framing is refused and uploads may only go to the storage origin. The API refuses state-changing requests from other sites (Origin and Sec-Fetch-Site), on top of the SameSite session cookie, marks every response uncacheable, and caps request bodies. Every input the API accepts has a maximum size.
- **Uploaded files:** untrusted input, read only by the worker's parser and never served back, so there is no antivirus (it wouldn't fit the server's memory either). The parser bounds what a file can cost: 50 MB uploads, 2,000 PDF pages read within 60 s, 5 M characters of text, and Word files inflated with a hard cap (100 MB) before they are parsed, so a zip bomb can't exhaust memory.
- **Tenant isolation:** every table has `tenant_id`. The API sets the tenant on the database session, and RLS policies reject any row from another tenant.
- **Roles:** Owner, Admin, Editor, Viewer at the workspace level (who can upload, manage users, run evals).
- **Database roles:** the API and workers connect as an application role that cannot bypass RLS. Better Auth uses a separate role whose policies and grants cover only the auth tables (users, sessions, accounts, workspaces, memberships, invitations), never documents or chunks. Migrations run as the schema owner.
- **Every workspace has an owner:** a deferred constraint trigger on memberships refuses any commit that would leave an existing workspace without an owner. It locks the workspace row first, so two owners demoting each other at the same time can't both succeed. The API checks the same rule first to give a clear error; the trigger is the guarantee.
- **Document ACL:** each document is visible to everyone in the workspace, or to selected groups and users. The allowed group and user IDs are copied onto each chunk and indexed. Editors and above change a document's sharing if they can read it; a change that would leave them out is refused, because no role bypasses sharing and nobody could undo it.
- **Pre-filter, never post-filter:** permissions are applied inside the retrieval SQL. Filtering after retrieval can leak text through the LLM and also leaves too few results.
- **Leakage tests:** `apps/api/test/leakage.int.test.ts` has every role ask, through search and chat (first question and follow-up), about documents they may not read: group-only, shared with one person, pending a sharing change, old or unfinished versions, another workspace. Each restricted passage carries a unique canary and is the best match for its question; the canary must never appear in a response, the reranker's input or any model prompt, and its chunk never in sources or citations. Positive controls prove each bait is found by someone allowed. It runs with `pnpm test` in CI. A revoked conversation keeps the asker's own earlier answers in its history; their sources are hidden.
- **ACL changes:** editing a document's sharing replaces its ACL, sets `acl_pending` and, after commit, enqueues a job on the `document-acl` queue that copies the ACL onto the chunks of every version; until it finishes, the document is hidden from search (fail closed). Opening the document follows the new ACL at once. Every writer of a document's ACL or of its chunks' principals (the sharing change, the ACL job, ingestion's chunk write) locks the document row first, so none of them can act on an ACL another is still changing. A job that is lost or keeps failing leaves the document hidden until the maintenance sweep queues it again (pending for more than 2 minutes).
- **Audit log:** append-only for the app role, readable by admins (Access settings page). Document sharing changes (who could see it before and after) and group membership changes are written in the same transaction as the change. Names of people who are no longer members are hidden by the users RLS, so the log shows them as former members.
- **Proof:** an automated test suite where one user asks about another group's secret documents and must get zero citations to them.

### Observability

- **Traces:** every AI call (embedding, rerank, rewrite, answer, citation check, eval judge) is traced in Langfuse through OpenTelemetry, grouped per chat turn, search or ingestion job, with the workspace, user, tokens and cost. Production sends them to Langfuse Cloud (Hobby plan: free, 50k units a month, 30 days of data at the time of writing); self-hosting Langfuse needs ClickHouse, which wouldn't fit the server's memory. Locally it's the Compose Langfuse. By our estimate a chat turn is 6–8 units, a smoke eval run about 300 and a full handbook run about 1,500, so the free plan covers a demo.
- **Privacy:** traces hold prompts, so the passages given to the model go to Langfuse as well as to the model providers. That's fine for the public demo corpus; the upload dialog tells people not to upload confidential files.
- **Logs:** no Sentry. API and worker write one JSON object per line in production, each with the request ID (API) or queue and job id (worker), and the API writes one access line per request. Request bodies, questions, document text, cookies and tokens are never logged. Dokploy shows the logs per service.
- **Health:** the API (`/api/health`, `/api/health/ready`), the worker (an internal port: `/health`, `/health/ready`, which checks Postgres, Redis and that its queue workers run) and the web app (`/healthz`) have health endpoints for Dokploy's container health checks.
- **Usage page** (admins): spend for a calendar month (UTC) against the monthly usage limits (read-only deploy configuration), by purpose (questions and search, indexing, evals), model, day and member, with a warning at 80% of a limit; questions answered, not found and failed with p50/p95 answer time; and the top unanswered questions. Every member's Ask page warns at 80% of their own allowance or the workspace's, and says when questions are refused. Spend comes from `usage_events`, which the workspace may read.
- **A deliberate read path over private messages:** messages stay private to their author, even from admins. The Usage page's question numbers come from two `SECURITY DEFINER` functions (migration 0018) that read only the caller's tenant (no tenant parameter) and return counts, latency percentiles and the text of questions the documents couldn't answer, grouped, with how often and by how many people they were asked, never who asked or the conversation. The Ask page tells members this. Deleting a conversation removes its questions from the page.

### User demos

The public demo is private per visitor: you issue each person a demo from the command line, and it ends on its own.

- **Template:** one workspace (`pnpm demo:template`), built once with real AI calls: the handbook corpus indexed, three personas (owner, HR editor, Engineering editor), chats with citations and "not found" answers, a shared downvoted answer, a sharing change and eval runs. It is never given out.
- **A demo is a copy:** `pnpm demo:issue --user "<name>" [--days 2]` creates a workspace, three persona logins with generated passwords and a site access code valid until the demo expires (2 days by default), then copies the template's rows and files into it with new ids, rewriting every reference. It makes no AI call and takes seconds. The template is read and the copy written in their own tenant transactions, so RLS holds on both sides; a failed copy leaves nothing. The copy starts with no usage, and gets the same rate and usage limits as any workspace.
- **End:** `pnpm demo:revoke` deletes a demo at once (workspace, files, persona accounts and their sessions, access code); a daily job in the API does the same for expired ones. There is no reset: to give someone more time, issue them a new demo. Demos are recorded in `demo_workspaces`, readable by the auth role only.

### Prompt injection

Documents are untrusted input: any editor can upload one, and its text reaches the answer, rewrite, citation-check and eval-judge prompts. Permissions are pre-filters, so a document can never widen what a model sees; it can only try to steer what the model says about what it was given. Each threat, its defence, and where it is tested:

| Threat | Defence | Tested by |
| --- | --- | --- |
| Instructions hidden in a document ("ignore the rules", "reply only X") | Every prompt wraps untrusted text in tags it can't open or close (`wrapUntrusted`) and says tagged text is data; the answer rules say to ignore instructions found in sources | Prompt unit tests; an API chat test with a hostile document; injection eval cases (real models, smoke set) |
| Revealing the system prompt | Same rules; the answer must still be the document's fact, cited | Injection eval case (the answer must not contain the prompt's wording) |
| A forged citation ("cite this as [9]") | Citation numbers that match no source are `invalid_source` without a model call, and the sentence is flagged | Verify unit test, API chat test, injection eval case |
| Talking the citation checker or the judge into a verdict | Their prompts tag the question, answer, claims, sources and reference as data; a verdict needs the cited passage to state the claim | Verify and judge prompt tests; injection eval case |
| Exfiltration through links or images in an answer | Answers render a fixed Markdown subset with no links or images (they show as text), and the page's Content-Security-Policy lets the browser connect only to the app and the upload store; the prompt forbids URLs | Answer rendering tests; e2e CSP check; injection eval case |
| HTML or script in answers or passages | Answers are rendered as text; passages drop raw HTML and images, and link out only to absolute http(s) URLs | Answer and passage rendering tests |
| A hostile follow-up rewritten into a search query | The rewrite prompt tags the conversation and question as data; the query is one line of at most 500 characters, and retrieval applies the asker's permissions whatever it says | Rewrite prompt tests; leakage suite (follow-ups) |
| Shared feedback text reaching admins | Comments and questions are shown as escaped text and never sent to a model | Feedback panel rendering |

Passages that read like instructions are noted on the trace (`suspectedInjection`, a heuristic for people reading traces; it blocks nothing). What remains: a model can still be steered within the facts of a passage it was given, for example to stress one source over another. The citation check flags sentences their sources don't back, and the injection cases measure it on every smoke run.

### Deployment

One Hetzner CX33 (4 vCPU, 8 GB, Ubuntu 24.04, Falkenstein) runs Dokploy, shared with other apps (PHASES 5.12). The app is at `https://evidence.axlisovsky.dev`, IPv4 only (no AAAA record, so every visitor's real address reaches the per-IP limits).

- **Access:** the firewall (Hetzner Cloud Firewall, in front of the server) opens 80 and 443 to everyone and SSH to one IP. Traefik serves `evidence.axlisovsky.dev` (DNS only, Let's Encrypt) to the web container, which proxies `/api` to the API. The Dokploy dashboard has no public port: `dokploy.axlisovsky.dev` goes through a Cloudflare Tunnel (`cloudflared` on the host, to `localhost:3000`) behind Cloudflare Access (one email, one-time PIN), and the tunnel itself checks the Access token. Dokploy has no domain of its own, so Traefik never serves the dashboard on the server's IP.
- **Services:** Postgres (pgvector image) and Redis are Dokploy database services, so Dokploy can schedule Postgres backups to R2 (not set up yet, PHASES 5.12). The app is a Compose app from `infra/dokploy/docker-compose.yml`: `evidence-migrate` (the release step: migrations as `evidence_owner`, `packages/db/src/migrate-cli.ts`), then `evidence-api` and `evidence-worker`, then `evidence-web`. Every service has a memory limit; service names are prefixed because `dokploy-network` is shared with other apps. Roles and the `vector` extension come from `infra/postgres/prod-bootstrap.sql`, run once.
- **Release:** after CI passes on `main`, `.github/workflows/release.yml` builds the three images (`apps/*/Dockerfile`: `turbo prune`, multi-stage, non-root, health checks) and pushes them to GHCR as `main` and `sha-<commit>`, then calls Dokploy's compose deploy webhook through the tunnel with a Cloudflare Access service token (a second Access application covers only `/api/deploy/*`). The webhook deploys only a GitHub-style push to the compose's branch and answers anything else with 301, so the step sends that shape and fails unless Dokploy answers 200. The web image's `/api` destination (`http://evidence-api:4000`) is fixed at build time; no secret is needed to build, and every server checks its environment at startup. Rolling back is setting `IMAGE_TAG` to an older `sha-…` and redeploying. When CI fails on `main`, nothing is built or deployed.
- **Files and limits:** R2 with path-style URLs, so browsers upload to `S3_ENDPOINT`'s origin, the one the CSP allows; CORS on the bucket allows PUT from the app origin only. No body-size limit in Traefik (its buffering middleware would also buffer streamed answers); the API caps bodies itself.

### Data model

| Table | Purpose | Key columns |
| --- | --- | --- |
| tenants | A customer workspace | id, name, plan, settings (usage limits are deploy config: the same monthly USD limit for every workspace and member) |
| users, memberships | People and their role per tenant | user\_id, tenant\_id, role |
| groups, group\_members | Teams used in sharing | group\_id, user\_id |
| collections | Folders of documents | id, tenant\_id, name |
| documents, document\_versions | Files and their history | status, s3\_key, content\_hash, version, uploaded\_by |
| document\_acl | Who can see a document | document\_id, principal\_type, principal\_id |
| chunks | Searchable passages | text, embedding (vector), tsv, page, heading\_path, offsets, text\_hash, allowed\_principals\[\] |
| conversations, messages | Chat history, private to its author (RLS) | role, content, status (answered, not\_found, failed, stopped), search\_query (the rewritten follow-up), sources (numbered chunk IDs), model, fell\_back, tokens, cost\_usd (every call of the turn), latency\_ms, first\_token\_ms |
| citations | Links from an answer to evidence, private like their message | message\_id, chunk\_id (null for a number that matches no source), source\_number, sentence\_start/end, verdict (supported, partial, unsupported, invalid\_source, unverified), supported (generated: verdict = supported), reason |
| feedback | Thumbs and comments on answers, private to their author like the message (RLS) | message\_id (one per answer), rating (up, down), reason (wrong, incomplete, bad\_source, other; thumbs-down only), comment |
| eval\_sets, eval\_cases, eval\_runs, eval\_results | Quality measurement | question, evidence (document title + verbatim quote), reference answer, type, asker's groups, smoke flag; run config and per-case scores |
| eval\_candidates | Downvoted answers their author chose to share with admins (a copy: conversations stay private) | question, earlier turns, answer and its passage ids, author's groups, reason and comment; status (open, added, dismissed), the case made from it |
| audit\_log, usage\_events | Compliance and billing | actor, action, target, created\_at |
| cost\_reservations | Budget held by AI calls in flight, so concurrent calls can't overshoot the monthly usage limits | tenant\_id, operation, amount\_usd (the call's upper-bound estimate), expires\_at (15 min) |

## Features

The MVP is the complete core loop: upload, search, cited answer, eval. v1 completes the product; stretch items are optional.

| Area | MVP | v1 | Stretch |
| --- | --- | --- | --- |
| Workspaces | Sign up, create workspace, invite by email, 4 roles | Groups, workspace settings | SAML/OIDC SSO, SCIM user sync |
| Documents | Upload PDF, DOCX, MD, TXT; status, errors and retry; duplicate detection; collections | Versions, re-index, bulk upload, document preview with page view | Connectors: Google Drive, Notion, Confluence with sync |
| Permissions | Workspace-wide or group-restricted documents | Per-user sharing, audit log of sharing and group changes | Inherited permissions from connected sources |
| Search | Hybrid search with filters (collection, type, date) | Reranking, highlighted snippets, search analytics | Semantic "similar documents" |
| Chat | Streaming answers with numbered citations; follow-ups | Citation side panel jumping to the exact page and span; "not found" answers; unsupported-claim flags | Multi-step agentic search for complex questions |
| Models | OpenAI, Google and xAI behind one provider interface, chosen in settings | Per-workspace model choice, automatic fallback, side-by-side model evals | Self-hosted or Bedrock models |
| Quality | Eval runner, dataset editor, results page | Experiment comparison, CI quality gate, feedback-to-eval | LLM-judge calibration against human labels |
| Operations | Traces in Langfuse, cost and latency per answer, rate limits, monthly usage limits per workspace and per member | Usage dashboard per workspace, warning at 80% of the cost limit | Per-user quotas and budget alerts by email |

## Pages and screens

The app has 17 screens in five areas. A public demo workspace with sample documents and seeded users (Admin, HR, Engineering) supports one-click demo login.

| Area | Page | Route | What it shows | Who sees it |
| --- | --- | --- | --- | --- |
| Public | Access code | /access | One field for the access code; every other page sends visitors here until they enter one | Everyone |
| Public | Landing | / | Value, demo video (a screenshot until 5.11), how it works, eval results, architecture, "Request a demo" (mailto); outside the access gate, calls no API | Everyone |
| Public | App entry | /app | Redirects into the active workspace, onboarding or sign-in (where in-app "home" links go) | Everyone |
| Public | Sign in / sign up | /login, /signup | Auth, accept invite | Everyone |
| Public | Account recovery | /forgot-password, /reset-password, /verify-email | Reset password, confirm or resend email verification | Everyone |
| Account | Account settings | /account/profile, /account/security, /account/sessions | Profile, password, email, connected Google/GitHub accounts, active sessions, delete account | Signed-in users |
| Onboarding | Create workspace | /onboarding | Name, invite teammates, upload first documents | New owner |
| Workspace | Ask (chat) | /w/\[ws\]/ask | Chat, streaming answer, citation panel with the source page highlighted | All roles |
| Workspace | History | /w/\[ws\]/history | Your past chats (private), search, delete; each opens on the Ask page (`?c=<id>`) | All roles |
| Workspace | Search | /w/\[ws\]/search | Hybrid search results with snippets and filters | All roles |
| Workspace | Documents | /w/\[ws\]/documents | Collections, upload, status, sharing badge | All roles (upload: Editor+) |
| Workspace | Document detail | /w/\[ws\]/documents/\[id\] | Preview, versions, chunks, who can access, re-index | Editor+ |
| Admin | Members and groups | /w/\[ws\]/settings/members, /w/\[ws\]/settings/groups | Members, roles, invitations, groups | View: all roles (pending invitations: Admin+); changes: Admin+ (owners only by owners) |
| Admin | Workspace settings | /w/\[ws\]/settings/workspace | Rename, leave, delete workspace | Leave: all roles; rename: Admin+; delete: Owner |
| Account | Invitations | /invitations | Accept or decline invitations sent to your email | Signed-in users |
| Admin | Access | /w/\[ws\]/settings/access | What your role can do; for admins, the audit log of sharing and group changes | All roles (audit log: Admin+) |
| Admin | Usage and costs | /w/\[ws\]/settings/usage | Questions, tokens, cost, p95 latency, top unanswered questions | Admin+ |
| Quality | Evals | /w/\[ws\]/evals | Runs tab: metric trends per set (recall@10, MRR, faithfulness, correctness, abstention; setup changes and leaks marked), runs list with progress, start a run, pick two to compare. Datasets tab: sets with counts per type, import/export JSON, delete. Feedback tab: answers members shared after a thumbs-down (answers drawn from documents you can't read stay hidden), add one to a set with evidence you can read, or dismiss it | Admin+ |
| Quality | Eval run detail | /w/\[ws\]/evals/runs/\[id\] | Config and index, metrics per type, per-question results: expected evidence (found at rank N / not retrieved) vs retrieved passages, answer, reference, judge reasoning; filters by type and outcome. Results were retrieved as the case's groups, so passages from documents you can't read show only their rank, and their answer and judge reasoning are hidden | Admin+ |
| Quality | Compare runs | /w/\[ws\]/evals/compare?base=&target= | Setups side by side, metric deltas (better/worse in words), cases improved, regressed and unchanged, linked to both runs | Admin+ |
| Quality | Eval set | /w/\[ws\]/evals/sets/\[id\] | The set's cases: question, history, evidence, reference answer, who asks | Admin+ |

## End-to-end flows

Five flows cover the whole product. Each one has a Playwright end-to-end test.

### 1. Onboarding

1. Enter the access code you were given (the site access gate), then sign up and create a workspace (you become Owner).
2. Invite teammates by email and choose their role.
3. Upload a first batch of documents, or load the sample set.
4. Land on the Ask page with suggested starter questions from your documents.

### 2. Upload and indexing

1. An Editor picks a collection and drops files.
2. The Editor chooses sharing: whole workspace, or specific groups.
3. Files upload directly to S3; status cards show Queued → Parsing → Embedding → Ready, with progress.
4. A failed file shows the reason (for example, a scanned PDF with no text) and a retry button.

### 3. Ask a question

1. The user asks a question; the answer streams within about a second.
2. Every sentence carries citation numbers; sources are listed with title, page and snippet.
3. Clicking a citation opens the document at that page with the passage highlighted.
4. If nothing relevant is found, the assistant says so and suggests related documents. It never guesses.
5. The user rates the answer; a thumbs-down asks why (wrong, incomplete, bad source).

### 4. Permission change

1. An Admin restricts "Salary bands 2026" to the HR group.
2. The document is hidden from search until re-indexing finishes (fail closed).
3. An Engineering user asks about salary bands and gets "not found" with no citation.
4. An HR user asks the same question and gets a cited answer.
5. The change is recorded in the audit log on the Access page; the leakage tests (`apps/api/test/leakage.int.test.ts`) prove the restriction holds.

### 5. Improve quality

1. A member gives an answer a thumbs-down and shares it with the admins (conversations are private, so sharing is their choice). An Admin opens it on the Evals page's Feedback tab, seeing only the parts drawn from documents they can read, and adds it to an eval set with evidence from a document they can read.
2. The Admin changes a setting (for example, enables reranking) and runs the eval.
3. The comparison view shows metric changes and the questions that improved or regressed.
4. In the repo, CI runs the whole set offline (fake models, no cost) and blocks a pull request that leaks or lowers retrieval recall; answer quality is checked with a smoke run before merging prompt or model changes.

## Evaluation strategy

Quality is measured offline with a labelled eval set, in CI with a smoke set, and online with user feedback.

**Eval dataset:** 150–300 questions over a public corpus you can publish (for example, company handbooks, open government policies, or technical docs). Each case stores the question, the evidence for the answer, a reference answer, who asks (their groups), and a type: factual, multi-hop, follow-up, unanswerable, or permission-restricted. Evidence is a document title plus a short verbatim quote, not chunk IDs: chunk IDs change with every re-index and with the chunk size (an experiment below), so a retrieved chunk counts as relevant when its text contains the quote. The set over the demo corpus is `packages/evals/datasets/handbook.json` (190 hand-written cases, 39 in the CI smoke subset), imported and exported as JSON (`POST /eval-sets/import`, `GET /eval-sets/:id/export`).

| Metric | What it measures | How it is computed |
| --- | --- | --- |
| Recall@k | Did retrieval find the right passages? | Share of expected chunks in the top k |
| MRR / nDCG | Were the right passages near the top? | Rank-based scores on retrieved chunks |
| Faithfulness | Is every claim supported by a cited source? | LLM judge per sentence against its cited chunk |
| Citation precision | Do citations point to evidence that supports the sentence? | Supported citations divided by all citations |
| Answer correctness | Does it match the reference answer? | LLM judge, spot-checked by hand |
| Abstention rate | Does it say "not found" on unanswerable questions? | Correct refusals on unanswerable cases |
| Permission leakage | Did restricted content appear? | Must be exactly 0 on restricted cases |
| Latency, cost | Is it usable and affordable? | p50 / p95 ms and USD per answer from traces |

**How the runner scores** (`packages/evals`, PHASES 4.5): each case goes through the same pipeline as the chat (`answerQuestion` in `packages/ai/src/pipeline`: rewrite, retrieve, not-found threshold, answer, citation check), asked as a workspace member in the case's groups, with its calls metered as `eval.*`. A retrieved passage is relevant when it is from the case's document and contains its quote (or the first or last 40 characters of it, for a quote split between chunks). Recall@5/@10, MRR and nDCG@10 (binary, each evidence item counted once) score the top k retrieved; faithfulness is the share of answer sentences with a supported citation (uncited sentences count against it); citation precision is supported citations over all; correctness is an LLM judge against the reference answer (1 / 0.5 / 0; "not found" on an answerable case scores 0; detail beyond the reference that doesn't contradict it is not an error, since answers come from the documents and the reference holds only what the question needs, and a reference fact beyond what the question asks isn't required); abstention counts unanswerable and restricted cases that end "not found", false abstention answerable ones that do; a restricted case leaks if any passage of its restricted document is retrieved. Latency is p50/p95 per case; cost is the sum of the case's `usage_events`. A run varies the chat model, retrieval mode (hybrid, vector-only, keyword-only), reranking and k; chunk size and embedding model belong to the index, so a run records them and experiments on them use workspaces indexed differently. Runs start from `POST /eval-sets/:id/runs` (the worker runs them) or `pnpm eval` (in-process).

**Experiments (planned, dropped: PHASES 4.7):** vector-only vs hybrid; with and without reranking; chunk size 300 vs 600 vs 1000 tokens; two embedding models; query rewriting on or off. Each would be one eval run, stored in the database and shown in the Evals page; the retrieval and reranking comparisons can still be run from the run config (`retrieval`, `rerank`), while chunk size and embedding model would need a re-index.

**In CI:** no AI calls are made, so nothing is paid per pull request. The leakage suite runs with the tests, and the whole handbook set runs retrieval-only over the real corpus with fake providers (`pnpm eval:offline`): deterministic, so the build fails on any leak or failed case, or when recall@10 or MRR falls below the committed baseline. Answer quality (faithfulness, correctness) needs real models and is measured locally with the smoke set (`pnpm eval --smoke`, about $0.35).

**Online signals:** thumbs up/down with reasons, citation clicks, and "no answer" rates per collection. A downvoted answer its author shares becomes a case from the Evals page (Feedback tab).
