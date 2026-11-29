# Audit Clue app image: Bun serves the API and the built web app on :8787 (see deploy/README.md).
# Secrets come from the environment at runtime (server .env), never from the build.
ARG BUN_VERSION=1.4.5

FROM oven/bun:${BUN_VERSION}-slim AS bun

# Install stages run on Node: vp (Vite+) needs Node >= 22 and chdb's install hook calls `node`.
FROM node:22-bookworm-slim AS manifests
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app
COPY package.json bun.lock ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/contracts/package.json packages/contracts/

FROM manifests AS deps
RUN bun install --frozen-lockfile --production

# Build the web app.
FROM manifests AS build
RUN bun install --frozen-lockfile
COPY . .
RUN bun run build

# Runtime: production dependencies, server source, contracts and the built web app.
FROM bun
ENV NODE_ENV=production
ARG GIT_COMMIT=unknown
ARG RELEASE=unknown
ENV AUDIT_CLUE_COMMIT=$GIT_COMMIT AUDIT_CLUE_RELEASE=$RELEASE
WORKDIR /app
COPY --from=deps /app ./
COPY packages/contracts packages/contracts
COPY contracts contracts
COPY apps/server apps/server
COPY --from=build /app/apps/web/dist apps/web/dist
# unzip unpacks the company records zip on first ingest; without it the records (staff, suppliers,
# policies) would be missing. data/, cache/, state/ and logs/ are written at runtime; mount them as
# volumes (deploy/compose.yaml).
RUN apt-get update && apt-get install -y --no-install-recommends unzip && rm -rf /var/lib/apt/lists/* \
  && mkdir -p data cache state logs && chown -R bun:bun data cache state logs
USER bun
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD ["bun", "-e", "fetch('http://127.0.0.1:8787/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["bun", "apps/server/src/index.ts"]
