# Architecture diagrams

Excalidraw diagrams that show how the system works, kept next to the code they describe and reviewed in pull requests like any other change.

## Diagrams

| Diagram | Shows | Source files it describes |
| --- | --- | --- |
| [auth.excalidraw](auth.excalidraw) | Authentication and authorization request flow: browser → Next.js → Better Auth / guards → Redis and Postgres, plus the security rules it enforces | `apps/api/src/auth`, `apps/api/src/tenancy`, `apps/web/src/proxy.ts`, `apps/web/next.config.ts` |
| [ingestion.excalidraw](ingestion.excalidraw) | Document ingestion (the indexing half of RAG): presigned upload → document and version in one transaction → BullMQ job → worker claims, reads, parses, chunks, reuses or embeds (metered), and writes chunks with the ACL copy; failures, retries, dead letters and the rules the flow enforces | `apps/web/src/features/documents`, `apps/api/src/documents`, `apps/api/src/storage`, `apps/worker/src/ingestion`, `apps/worker/src/maintenance`, `packages/ai/src/embeddings`, `packages/ai/src/usage`, `packages/db/src/schema/documents.ts`, `packages/shared/src/jobs.ts` |
| [multi-tenancy.excalidraw](multi-tenancy.excalidraw) | Multi-tenancy: who connects as which database role, how the tenant is set per transaction, what each role can reach in each group of tables, and the RLS rules | `packages/db/src/schema`, `packages/db/src/tenant-context.ts`, `packages/db/migrations`, `infra/docker/postgres/init`, `apps/api/src/tenancy`, `apps/worker/src/tenancy` |

Planned (step 5.8 in `docs/PHASES.md`): system architecture, query pipeline, permission check, data model, eval loop, deployment (Hetzner with Dokploy and Traefik, R2, Langfuse Cloud).

## Files

- `<topic>.excalidraw`: the source of truth. Plain JSON, so it diffs in Git and Claude Code can edit it.
- `<topic>.svg`: exported image for GitHub and Markdown. Re-export it whenever the source changes, in the same commit.

## Viewing and editing

- **VS Code:** install the recommended extension *Excalidraw* (`pomdtr.excalidraw-editor`, listed in `.vscode/extensions.json`), then open any `.excalidraw` file. It opens as an editable canvas and saves back to the same file.
- **Browser:** drag the file onto excalidraw.com, edit, then use *Save to… → Save to disk*, which writes a `.excalidraw` file. Excalidraw runs in the browser; the file is uploaded only if you use its share or collaboration features.
- **Export:** in the editor menu, *Export image → SVG*, saved as `<topic>.svg` next to the source.

## Conventions

- **One concern per diagram.** If it no longer fits on a screen, split it.
- **Stable element IDs.** Every element has a readable kebab-case `id` (`guard-roles`, `redis`, `a-tx-handler` for arrows), so a diff names what changed and Claude Code can update one element without touching the rest. When adding elements in the editor, the IDs are random. Ask Claude to rename them, or leave them if the element is decorative.
- **Colours by layer.** Blue = browser, green = `apps/web`, orange = `apps/api` (dark orange = Better Auth, or failure handling), teal = `apps/worker`, purple = data stores and external services, red = security rules.
- **Name real code.** Boxes use the names in the code (`AuthGuard`, `TenantTransactionInterceptor`, `evidence_auth`), and the subtitle lists the source paths, so a reviewer can check each box against the code.
- **Rules box.** Diagrams of a security-relevant flow end with the rules the flow enforces, worded as checkable statements.

## Keeping diagrams correct

A diagram is wrong as soon as the code it describes changes. So:

1. A change that alters a flow a diagram shows updates that diagram (and its SVG) in the same pull request.
2. To review a diagram against the code, ask Claude Code: *"Review docs/diagrams/auth.excalidraw against the code it lists and fix anything out of date."* It reads the source paths in the subtitle and edits elements by ID.
3. To change a diagram, either edit it in the editor or describe the change to Claude Code (*"add a box for the audit log after the handler"*), then open it to check the layout and re-export the SVG.
