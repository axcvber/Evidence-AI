# Production image of @evidence/api. Built from the repository root:
#   docker build -f apps/api/Dockerfile -t evidence-ai-api .
# GitHub Actions builds it on main (.github/workflows/release.yml); never on the server.
# The same image runs the release step (migrations, `node /app/packages/db/dist/migrate-cli.js`)
# and the CLIs (`node dist/scripts/access.js add --label <name>`, `node dist/scripts/demo.js …`).
ARG NODE_IMAGE=node:24-slim

FROM ${NODE_IMAGE} AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH TURBO_TELEMETRY_DISABLED=1
# The version in package.json's packageManager.
RUN npm install -g pnpm@11.5.0 && npm cache clean --force
WORKDIR /app

# Only the workspace packages this app depends on, and their part of the lockfile.
FROM base AS prune
COPY . .
RUN pnpm dlx turbo@2.11.7 prune @evidence/api --docker

FROM base AS build
COPY --from=prune /app/out/json/ ./
RUN pnpm install --frozen-lockfile
COPY --from=prune /app/out/full/ ./
RUN pnpm exec turbo run build --filter=@evidence/api
# Drop dev dependencies; the store already holds everything, so nothing is downloaded.
RUN CI=true pnpm install --prod --frozen-lockfile --offline

FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production
WORKDIR /app
# The whole pruned workspace: packages/db/migrations, packages/evals/{corpus-local,datasets} and
# pnpm-workspace.yaml (the repo root the demo scripts look for) are read at runtime.
COPY --from=build --chown=node:node /app ./
USER node
WORKDIR /app/apps/api
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:4000/api/health').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "dist/main.js"]
