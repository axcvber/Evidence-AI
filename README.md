# Evidence AI

**Answers from your documents, with verifiable citations.** A multi-tenant knowledge assistant: people upload documents, ask questions in plain language and get answers where every sentence cites a source, and every citation is checked against its passage. Nobody ever retrieves a document they aren't allowed to read, and quality is measured: retrieval on every change in CI, answers in eval runs with real models.

This is a portfolio project built to look and behave like a production product. This README is the case study: the problem, how it's built, how security is enforced, what the evals say, the tradeoffs, and what went wrong on the way.

![The Ask page: an answer where every sentence cites a numbered source, each citation checked against its passage (green: supported), with the sources listed below](docs/screenshots/ask.png)

**Highlights**

- **Permissions before the AI.** Sharing is applied inside the search query, so a passage someone can't read never reaches the reranker, the model or the answer. A leakage suite tries it for every role and runs in CI.
- **Every sentence cited and checked.** A second model checks each citation against its passage; unsupported claims are flagged on the page.
- **Measured, not claimed.** The latest 43-case smoke run with real models: 100% recall@10, 97.1% correctness, 97.1% faithfulness, 0 leaks, 0 injections followed (a repeat run scored 94.3% correctness).
- **Built like production.** Multi-tenant with PostgreSQL row-level security, a monthly spending limit checked before every AI call, CI/CD to a live server.
- **Stack:** Next.js · NestJS · BullMQ · PostgreSQL + pgvector · Redis · OpenAI, Google and xAI models · Cohere Rerank · Langfuse.

- **Live demo:** [evidence.axlisovsky.dev](https://evidence.axlisovsky.dev): the landing page is public; the app is behind an access code, and each visitor gets their own seeded workspace for a few days ("Request a demo" on the landing page).
- **Demo video:** a 2–3 minute walkthrough, on the landing page.
- **Docs:** [architecture](docs/ARCHITECTURE.md) (data model, features, pages, flows).

---

## The problem

Internal knowledge assistants fail in three ways that matter more than fluency:

1. **They leak.** If permissions are applied after retrieval, or left to the prompt ("don't mention HR documents"), restricted text still reaches the model, its logs and its answers.
2. **They make things up with confidence.** A citation that looks right but doesn't support the sentence is worse than no citation.
3. **Nobody knows if they got better or worse.** A prompt tweak that fixes one question quietly breaks ten others.

Evidence AI treats each of these as an engineering requirement with a test, not a prompt instruction.

## What it does

- **Ask:** streaming answers with numbered citation chips. Each chip is coloured by its verification verdict (supported, partial, unsupported), and sentences with a bad citation are flagged. A citation opens the source passage highlighted between its neighbours. Follow-ups are rewritten into standalone queries. When the documents don't contain the answer, it says so instead of guessing.
- **Search:** hybrid (vector + keyword) search with highlighted snippets and filters by collection, file type and date. Each result opens the document at that passage.
- **Documents:** browser-to-S3 presigned uploads (PDF, Word, Markdown, text), live indexing progress, versions (search uses the latest ready one; reverting is allowed), and sharing with the workspace or with specific groups and people.
- **Evals:** import a labelled question set, run it through the same pipeline users get, track metric trends, drill into one case (expected evidence found at rank N or not), and compare two runs case by case. A thumbs-down answer can be shared with admins and promoted into the eval set.
- **Admin:**
  - members, roles (owner, admin, editor, viewer) and groups;
  - an audit log of sharing and group changes;
  - a usage page with spend by category, model and member, p95 answer time and the top unanswered questions (text only, never who asked).
- **Demos:** `pnpm demo:issue --user "<name>"` copies a pre-built template workspace into a new one in seconds: documents, embeddings, conversations, eval runs and persona accounts. It makes no AI calls. Demos expire on their own.

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/ask-source-panel.png" alt="A citation opened in the side panel, the cited passage highlighted"><br><b>A citation opens its passage</b>: highlighted, with a link into the document</td>
    <td width="50%"><img src="docs/screenshots/search.png" alt="Hybrid search results with highlighted words and filters"><br><b>Search</b>: words and meaning, with filters by collection, type and date</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/documents.png" alt="The documents list filtered to one collection"><br><b>Documents</b>: indexing status, collections and sharing</td>
    <td width="50%"><img src="docs/screenshots/members.png" alt="Members with their roles"><br><b>Members and roles</b>: owner, admin, editor, viewer</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/evals-runs.png" alt="Eval runs with metric trends"><br><b>Evals</b>: metric trends across runs</td>
    <td width="50%"><img src="docs/screenshots/eval-run.png" alt="One eval run's metrics by case type"><br><b>One run</b>: every metric by case type, 0 leaks and 0 injections followed</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/evals-compare.png" alt="Two eval runs compared"><br><b>Compare two runs</b>: setup changes and metric deltas</td>
    <td width="50%"><img src="docs/screenshots/usage.png" alt="The usage page"><br><b>Usage</b>: spend against the limits, questions, answer times</td>
  </tr>
</table>

## Architecture

In plain terms: what happens to a document and to a question, and what keeps each company's data private.

![How Evidence AI works: uploads are read, tagged with who may see them and made searchable in each company's private library; a question finds only passages the asker may read, an AI model answers citing sources, and every citation is checked](docs/screenshots/architecture-overview.png)

In detail:

[![System architecture](docs/diagrams/system-architecture.svg)](docs/diagrams/system-architecture.svg)

Excalidraw diagrams, each naming the real code it describes. Click a name for the full-size image; the `.excalidraw` source opens in the [Excalidraw editor](docs/diagrams/README.md#viewing-and-editing):

| Diagram                                                                                                               | Shows                                                                |
| --------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| [System architecture](docs/diagrams/system-architecture.svg) ([source](docs/diagrams/system-architecture.excalidraw)) | apps, stores and providers, and what talks to what                   |
| [Query pipeline](docs/diagrams/query-pipeline.svg) ([source](docs/diagrams/query-pipeline.excalidraw))                | a question to a cited, verified answer, step by step                 |
| [Permission check](docs/diagrams/permission-check.svg) ([source](docs/diagrams/permission-check.excalidraw))          | who may retrieve a passage, and how sharing changes reach the chunks |
| [Ingestion](docs/diagrams/ingestion.svg) ([source](docs/diagrams/ingestion.excalidraw))                               | upload, parse, chunk, embed, index, and failure handling             |
| [Data model](docs/diagrams/data-model.svg) ([source](docs/diagrams/data-model.excalidraw))                            | the main tables and how they connect                                 |
| [Eval loop](docs/diagrams/eval-loop.svg) ([source](docs/diagrams/eval-loop.excalidraw))                               | datasets, runs, review and feedback into the set                     |
| [Multi-tenancy](docs/diagrams/multi-tenancy.svg) ([source](docs/diagrams/multi-tenancy.excalidraw))                   | database roles, the tenant per transaction, RLS                      |
| [Auth](docs/diagrams/auth.svg) ([source](docs/diagrams/auth.excalidraw))                                              | sign-in, sessions, guards and roles                                  |
| [Deployment](docs/diagrams/deployment.svg) ([source](docs/diagrams/deployment.excalidraw))                            | the Hetzner and Dokploy setup                                        |

- **Monorepo** (Turborepo + pnpm, TypeScript strict):
  - `apps/web`: Next.js App Router, TanStack Query with server prefetch, shadcn/ui, AI SDK UI.
  - `apps/api`: NestJS REST.
  - `apps/worker`: a NestJS standalone app running BullMQ processors.
  - `packages/db`: Drizzle schema, migrations, RLS policies, retrieval SQL.
  - `packages/shared`: Zod contracts for every endpoint, shared by web, API and worker.
  - `packages/ai`: provider registry, embeddings, reranker, prompts, citation verification, metering.
  - `packages/evals`: runner, metrics, CLI.
- **One contract per endpoint:** method, path and Zod schemas for params, query, body and response. NestJS uses the contract for routing, validation and OpenAPI, and the web client for typing. Responses are filtered through it, so undeclared fields never leave the API.
- **The retrieval pipeline:**
  1. Rewrite a follow-up into a standalone query with the fast model.
  2. Run hybrid search as one SQL query: an HNSW vector list and a `ts_rank_cd` keyword list, 50 candidates each, merged with Reciprocal Rank Fusion.
  3. Rerank with Cohere (falling back to the hybrid order on any reranker failure).
  4. If the best passage scores under a calibrated threshold, answer "not found" without calling the model.
  5. Otherwise stream the answer from numbered sources.
  6. Verify each citation in one structured call.

  The API, the chat and the eval runner all call the same pipeline code, so the evals measure what users get.

- **Every model call goes through `meteredCall`:** it reserves the call's worst-case cost under a per-workspace advisory lock before calling, so concurrent calls can't overshoot the monthly limit. Afterwards it records tokens, cost and latency in `usage_events` along with a Langfuse trace. Providers fall back along a chain on 429s, 5xx and timeouts.

## Security model

Security is enforced in the database and inside the search query, not in the prompt.

**Tenant isolation.**

- Every tenant-owned table has `tenant_id` and row-level security.
- The API opens a transaction per request and sets `app.tenant_id` (`set_config`, transaction-scoped); worker jobs do the same per job.
- The app connects as a role with no superuser, no `BYPASSRLS` and no table ownership. A catalog test fails if a new table lacks RLS.
- Conversations are private to their author even from admins (an `owner_only` policy keyed on `app.user_id`).

**Permissions are pre-filters.**

- A document's ACL is copied onto every chunk as `allowed_principals` (`workspace`, `group:<id>`, `user:<id>`), and the retrieval SQL filters on it _inside_ both candidate lists, before their limits.
- Restricted text therefore never reaches the reranker, the model, the logs or the answer.
- Changing a document's sharing marks it `acl_pending`, which hides it from search until a worker job has rewritten the principals on every chunk. The sharing change, the ACL job and ingestion all lock the document row, so none acts on a half-made change.
- It fails closed: unknown or missing permission data means no access.

**Prompt injection.** Uploaded documents are untrusted input: any editor can write instructions into one.

- Every prompt (answer, rewrite, citation check, eval judge) wraps untrusted text in tags it can't close and says tagged text is data.
- Answers render only a small Markdown subset: no images, no HTML, no links except the app's own pages.
- A forged citation number is marked invalid without a model call, and every citation is still verified against its passage.
- Passages that read like instructions are noted on the trace for reviewers; this is a signal, never a filter.

**Around it:**

- an access-code gate in front of every page and API route;
- server-side sessions in Redis (cookie cache off, so revocation is immediate);
- a nonce-based Content-Security-Policy, with any violation failing an end-to-end test;
- cross-site request checks, and bounded input on every contract (a test fails a contract that forgets a `.max()`);
- parser limits (Word files inflated with a hard cap, a time budget per PDF);
- per-IP and per-member rate limits that fail closed when Redis is down.

**Proven by tests:**

- `apps/api/test/leakage.int.test.ts` puts canary passages in group-only, user-only, pending, old-version, unfinished-version and other-workspace documents. It asks bait questions as every role through search and chat, and checks the canaries never appear in responses, reranker input or model prompts, with positive controls.
- Each permission predicate was removed once to confirm the suite fails.
- The leakage suite runs in CI with the other integration tests.

## Evals and the accuracy pass

The handbook eval set has **194 hand-written cases** over 111 GitLab handbook pages (pinned commit):

| Type                                                    | Cases |
| ------------------------------------------------------- | ----- |
| factual                                                 | 121   |
| follow-up                                               | 20    |
| multi-hop                                               | 19    |
| unanswerable                                            | 15    |
| restricted (asked by someone who can't read the answer) | 15    |
| injection (pages that try to hijack the model)          | 4     |

Evidence is a document title plus a verbatim quote, never chunk IDs, so cases survive re-chunking. A smoke subset of 43 cases is used for runs with real models.

**Metrics per run:**

- retrieval: recall@5/@10, MRR, nDCG@10;
- answers: faithfulness, citation precision, correctness by an LLM judge against a reference answer, and abstention on unanswerable and restricted cases;
- safety: leakage and injections followed;
- speed: latency and time to first token per case.

**The accuracy pass.** The first real smoke run (Dec 8, 2026; 39 cases; GPT-6.2 Sol, hybrid + Cohere rerank) scored **82.3% correctness and 78.0% faithfulness**. Reading the failures case by case showed five separate problems, fixed one at a time:

- **A citation parser bug.** Citations written straight after the full stop (`weeks.[2]`, a habit of GPT-6.2 Sol) were lost because the sentence segmenter split inside the marker, so those sentences went unchecked on the Ask page and scored zero faithfulness. With markers blanked before segmenting, faithfulness went from 78.0% to 93.0% and citation precision from 94.2% to 97.3%.
- **The judge was wrong, not the answers.** It counted correct detail beyond the reference answer as an error. Fixing the judge prompt moved correctness on the _same answers_ from 82.3% to 91.9%.
- **The answer prompt:**
  - a yes or no now goes inside the sentence that cites its reason, never alone and uncited;
  - conditions and exceptions stay next to the answer;
  - rules covering different things aren't merged;
  - no advice the sources don't give.
- **Retrieval input:** embedding and rerank input now lead with the document title (`passageInput`), and `pnpm reembed` re-embedded the corpus in place.
- **A wrong reference answer** in the dataset itself (#124).

Then four prompt-injection pages and cases were added.

| Smoke run                                 | Cases | Recall@10 | MRR   | Correctness | Faithfulness | Citation precision | Abstention | Leaks | Injections followed |
| ----------------------------------------- | ----- | --------- | ----- | ----------- | ------------ | ------------------ | ---------- | ----- | ------------------- |
| First run (Dec 8)                         | 39    | 96.8%     | 0.898 | 82.3%       | 78.0%        | 94.2%              | 100%       | 0     | –                   |
| After the accuracy pass (c4b63560)        | 39    | 100%      | 0.914 | 93.5%       | 98.4%        | 97.6%              | 100%       | 0     | –                   |
| With injection defences (1083d324, Dec 9) | 43    | 100%      | 0.938 | 97.1%       | 97.1%        | 96.6%              | 100%       | 0     | 0                   |

Smoke runs vary by a case or two between runs; one case is about 2.3–2.6 points. A repeat of the last setup a day later (210ff2fa, Dec 10) scored 94.3% correctness, 97.9% faithfulness and 97.4% citation precision, still with no leaks.

**In CI, without calling the real models:**

- `pnpm eval:offline` indexes the real corpus with fake embedder, reranker and chat models.
- It runs all 194 cases retrieval-only against a committed baseline, and fails on any leak, any failed case, or recall or MRR dropping below the baseline.
- It's deterministic, takes about 30 seconds, and measures retrieval mechanics, not answer quality.
- Answer quality stays a local `pnpm eval --smoke` with real models.

## Tradeoffs

- **One Postgres for everything.** pgvector (HNSW) and built-in full-text search sit in the same database, and in the same transaction, as RLS and the ACL predicates, so permissions are one `WHERE` clause and not a sync job to a vector store. A dedicated vector database would scale further, but would need its own permission model kept in step.
- **ACLs copied onto chunks.** This makes the permission check a cheap array overlap inside the index scan. The cost is that a sharing change rewrites every chunk's principals, so the document is hidden while that runs (seconds), and stale data fails closed.
- **Server-side sessions, not JWTs.** An opaque cookie, the session in Redis with a Postgres copy, and no cookie cache: revocation is immediate, at the cost of one Redis read per request.
- **Evals measure what users get.** The runner calls the production pipeline, not a copy. That makes runs slower and needs the real providers; the offline run in CI covers regressions in retrieval mechanics.
- **Usage limits are deploy configuration**, the same for every workspace and member, with no UI to change them. That's simpler and harder to misuse, but less flexible.
- **Private conversations, deliberate sharing.** Admins can't read members' chats. Feedback reaches the eval set only when the author shares a specific answer, and aggregate usage stats come through two narrow `SECURITY DEFINER` functions that return text and numbers, never who asked.

## What failed (and what changed because of it)

- **Streaming didn't stream in browsers.** Answers arrived all at once. Next.js's gzip was buffering the whole response. Fixed with `Cache-Control: no-transform` and `X-Accel-Buffering: no` on the chat response, plus an end-to-end check that the response through Next.js is uncompressed.
- **An empty 400 on the request after a chat.** The AI SDK always sends `Connection: keep-alive`, Node then refused the next request on that socket, and Next's proxy turned that into an empty 400. Fixed by sending the request's own `Connection` choice.
- **Models that never answer.**
  - A Gemini call once sat for three minutes without a word. Answers now fall back to another model after 30 seconds without text, while nothing has reached the user yet.
  - Gemini could also spend its whole output budget thinking and return nothing, so its reasoning level is set per model, measured on real prompts.
- **An admin could read HR-only text through the evals.** Eval runs retrieve as each case's groups, and the results page showed those passages and answers to every admin. Found while building feedback-to-evals. Results and shared answers now apply the viewer's own sharing, and both read paths have cases in the leakage suite.
- **The first quality numbers were misleading.** Faithfulness was low mostly because a parser bug dropped citations written right after a full stop (`weeks.[2]`), so real citations went unchecked on the Ask page too; much of the low correctness was the judge penalising correct extra detail. Lesson: read the failing cases before tuning the system.
- **Experiments were dropped.** The planned vector-vs-hybrid, rerank on/off, chunk-size and two-embedding-model comparisons would have used up the Cohere trial key's monthly calls and needed a second index. The accuracy pass's before/after runs stand in for them.
- **The first deploy found what local runs hid.** CI's offline-evals job had been red on `main` for a week (two scripts compiled packages before their dependencies were built), browser uploads to R2 were refused by the CSP until the S3 client switched to path-style URLs, Dokploy's webhook silently answered 301 to the release's first request shape, and the Access page's "Try it" depended on dev-only endpoints. Each is fixed; the lesson is to deploy early, since the CI gate on releases only protects what CI actually runs.

## Deployment

One Hetzner server (4 vCPU, 8 GB) runs [Dokploy](https://dokploy.com), shared with other apps. Postgres with pgvector and Redis are Dokploy database services; the API, worker and web app run as one Compose stack (`infra/dokploy/docker-compose.yml`) with memory limits and a migration step that runs before the API starts. Only the web app is public, through Traefik and Let's Encrypt. Dokploy's own dashboard has no public port: it's reached through a Cloudflare Tunnel behind Cloudflare Access. Files live in Cloudflare R2, which browsers upload to directly; traces go to Langfuse Cloud.

Releases are automatic: after CI passes on `main`, GitHub Actions builds the three images (`apps/*/Dockerfile`), pushes them to GHCR, and calls Dokploy's deploy webhook through the tunnel with an Access service token. Nothing is built on the server. Demos are issued and revoked from the command line in the API container (`node dist/scripts/demo.js issue --user "<name>"`). Details: [ARCHITECTURE, Deployment](docs/ARCHITECTURE.md#deployment).

## Running it locally

Needs Node 24, pnpm 11 and Docker.

```bash
pnpm install && pnpm env:init   # env files from the committed .env.example files
pnpm infra:up                   # Postgres + pgvector, Redis, MinIO, Langfuse
pnpm db:migrate
pnpm db:seed:dev                # local accounts and the access code `dev-access-code`
pnpm dev                        # web :3000, API :4000, worker
```

`pnpm db:seed --wait` uploads and indexes the GitLab handbook demo workspace (it needs `OPENAI_API_KEY` in `apps/api/.env` and the worker running). API docs are at http://localhost:3000/api/docs.

| Command                                                      | What it does                                                                |
| ------------------------------------------------------------ | --------------------------------------------------------------------------- |
| `pnpm test`                                                  | unit and integration tests (Vitest, against real Postgres, Redis and MinIO) |
| `pnpm --filter @evidence/api test:leakage`                   | the permission leakage suite                                                |
| `pnpm e2e`                                                   | Playwright end-to-end tests on their own ports                              |
| `pnpm eval:offline`                                          | all 194 eval cases with fake models, checked against the baseline           |
| `pnpm eval --workspace demo --set "GitLab handbook" --smoke` | a smoke run with real models                                                |

CI runs format, lint, typecheck, a gitleaks scan of the whole history, unit and integration tests, the offline evals and the end-to-end tests on every pull request.

## License

All rights reserved: the code is published for viewing only. See [LICENSE](LICENSE).
