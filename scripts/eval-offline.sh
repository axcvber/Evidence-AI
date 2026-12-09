#!/usr/bin/env bash
# pnpm eval:offline [--write-baseline]
#
# The handbook eval set over the real corpus with fake providers: hash vectors, a word-overlap
# reranker and offline chat models, so no AI call is made and nothing is paid. It builds the API
# and worker, starts a worker, seeds the demo workspace (pnpm db:seed --wait: the real upload and
# indexing path), runs every case retrieval-only and checks the committed baseline (leaks,
# failed cases, recall and MRR). The numbers measure retrieval mechanics, not answer quality.
#
# Needs Postgres, Redis and MinIO up and the database migrated. Uses the apps' env files;
# DATABASE_URL / AUTH_DATABASE_URL in the environment override them (locally, point them at
# evidence_test so the real demo workspace, indexed with real vectors, is never touched).
set -euo pipefail
cd "$(dirname "$0")/.."

export EMBEDDINGS_PROVIDER=fake RERANKER=fake CHAT_PROVIDER=fake LANGFUSE_ENABLED=false
# Its own queues, so a dev worker that is running never picks these jobs up (with real keys).
export QUEUE_PREFIX="${QUEUE_PREFIX:-evidence:offline-evals}"
BASELINE=packages/evals/baselines/handbook-offline.json

pnpm turbo run build --filter=@evidence/api --filter=@evidence/worker

WORKER_LOG="$(mktemp -t evidence-offline-worker.XXXXXX)"
(cd apps/worker && exec node --env-file-if-exists=.env dist/main.js) >"$WORKER_LOG" 2>&1 &
WORKER_PID=$!
cleanup() {
  kill "$WORKER_PID" 2>/dev/null || true
  wait "$WORKER_PID" 2>/dev/null || true
}
trap cleanup EXIT

if ! pnpm db:seed --wait; then
  echo "Seeding failed; worker log:" >&2
  tail -n 50 "$WORKER_LOG" >&2
  exit 1
fi

pnpm eval --workspace demo --set "GitLab handbook" --retrieval-only --baseline "$BASELINE" "$@"
