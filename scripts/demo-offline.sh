#!/usr/bin/env bash
# pnpm demo:offline
#
# The user demo lifecycle with fake providers (no AI calls, nothing paid): builds the demo
# template (the corpus uploaded and indexed by a real worker, then the showcase through the
# real chat, sharing and eval services), issues a demo from it (which fails if any demo page
# would be empty), lists it and revokes it. CI runs it after the offline evals.
#
# Needs Postgres, Redis and MinIO up and the database migrated. Like eval:offline, it uses the
# apps' env files; locally, point DATABASE_URL and AUTH_DATABASE_URL at evidence_test so the
# real template (built with real AI calls) is never touched: --refresh replaces the template.
set -euo pipefail
cd "$(dirname "$0")/.."

export EMBEDDINGS_PROVIDER=fake RERANKER=fake CHAT_PROVIDER=fake LANGFUSE_ENABLED=false
export ANSWER_MIN_RELEVANCE="${ANSWER_MIN_RELEVANCE:-0.1}"
export QUEUE_PREFIX="${QUEUE_PREFIX:-evidence:offline-demo}"
USER_LABEL="Offline check $(date +%s)"

pnpm turbo run build --filter=@evidence/api --filter=@evidence/worker

WORKER_LOG="$(mktemp -t evidence-offline-demo-worker.XXXXXX)"
(cd apps/worker && exec node --env-file-if-exists=.env dist/main.js) >"$WORKER_LOG" 2>&1 &
WORKER_PID=$!
cleanup() {
  (cd apps/api && node --env-file-if-exists=.env dist/scripts/demo.js revoke --user "$USER_LABEL") || true
  kill "$WORKER_PID" 2>/dev/null || true
  wait "$WORKER_PID" 2>/dev/null || true
}
trap cleanup EXIT

demo() { (cd apps/api && node --env-file-if-exists=.env dist/scripts/demo.js "$@"); }

if ! demo template --refresh; then
  echo "Building the template failed; worker log:" >&2
  tail -n 50 "$WORKER_LOG" >&2
  exit 1
fi
demo issue --user "$USER_LABEL"
demo list
