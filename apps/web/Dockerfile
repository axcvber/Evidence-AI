# Production image of @evidence/web (Next.js standalone output). Built from the repository root:
#   docker build -f apps/web/Dockerfile -t evidence-ai-web .
# GitHub Actions builds it on main (.github/workflows/release.yml); never on the server.
ARG NODE_IMAGE=node:24-slim

FROM ${NODE_IMAGE} AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH TURBO_TELEMETRY_DISABLED=1 NEXT_TELEMETRY_DISABLED=1
# The version in package.json's packageManager.
RUN npm install -g pnpm@11.5.0 && npm cache clean --force
WORKDIR /app

# Only the workspace packages this app depends on, and their part of the lockfile.
FROM base AS prune
COPY . .
RUN pnpm dlx turbo@2.11.7 prune @evidence/web --docker

FROM base AS build
COPY --from=prune /app/out/json/ ./
RUN pnpm install --frozen-lockfile
COPY --from=prune /app/out/full/ ./
# next.config reads only these at build time, and the /api rewrite's destination is fixed in the
# build output: `evidence-api` is the API's service name in infra/dokploy/docker-compose.yml. No secret is
# needed to build; the server checks its full environment when it starts (src/instrumentation.ts).
ARG API_URL=http://evidence-api:4000
ENV NODE_ENV=production API_URL=${API_URL}
RUN pnpm exec turbo run build --filter=@evidence/web

FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
WORKDIR /app
# The standalone server keeps the monorepo layout (apps/web/server.js); static files and public/
# are copied next to it, as Next's docs describe.
COPY --from=build --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=node:node /app/apps/web/public ./apps/web/public
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/healthz').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "apps/web/server.js"]
