# SPDX-License-Identifier: AGPL-3.0-or-later
# The Eigenbeleg API (and the web UI it serves), for a container with a
# read-only root filesystem. Only production dependencies: the API's and the
# agent's (the market agent runs from this image as a second container,
# deploy/compose.yaml); no Playwright, no video tools.
# Stage 1: build the web UI (Vite) into apps/web/dist.
FROM node:22-alpine AS web
# The Akash CORS proxy's URL (deploy/akash-proxy), baked into the page and its CSP at build time
# (issue #5); empty: Akash is read as far back as the public node keeps it.
ARG VITE_AKASH_INDEXER=
ENV VITE_AKASH_INDEXER=$VITE_AKASH_INDEXER
# The commit the footer names and its instant; no .git is copied, so the
# image workflow hands them in. Left empty, the footer leaves the stamp out.
ARG SOURCE_COMMIT=
ARG SOURCE_COMMIT_DATE=
ENV SOURCE_COMMIT=$SOURCE_COMMIT SOURCE_COMMIT_DATE=$SOURCE_COMMIT_DATE
WORKDIR /build
COPY package.json package-lock.json ./
COPY packages ./packages
COPY apps ./apps
RUN npm ci --workspace=apps/web --include-workspace-root=false --ignore-scripts --no-audit --no-fund \
 && npm run build --workspace=apps/web

# Stage 2: the API, which serves the built UI at /ui/.
FROM node:22-alpine

WORKDIR /app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000

# Which commit this image is built from, and its instant: GET /, /health and /openapi.json name
# them (apps/api/src/build.js), as the page's footer does. The image workflow hands them in.
ARG SOURCE_COMMIT=
ARG SOURCE_COMMIT_DATE=
ENV SOURCE_COMMIT=$SOURCE_COMMIT SOURCE_COMMIT_DATE=$SOURCE_COMMIT_DATE

# apps/api/production marks this image as a production build: the API then takes mainnet
# payments only and refuses to start with a testnet network, PAYWALL=none or the development
# flag (apps/api/src/release.js). It belongs to root on a read-only filesystem, so .env cannot
# remove it.
# The workspace manifests first, so the dependency layer is cached.
COPY package.json package-lock.json ./
COPY packages ./packages
COPY apps ./apps
RUN npm ci --omit=dev --workspace=apps/api --workspace=apps/agent --include-workspace-root=false --ignore-scripts --no-audit --no-fund \
 && npm cache clean --force \
 && rm -rf apps/agent/test apps/api/test apps/web/test packages/*/test \
 && echo 'production build: mainnet payments only (apps/api/src/release.js)' > apps/api/production
COPY --from=web /build/apps/web/dist ./apps/web/dist

# The data directory (subscriptions, logos, DOI payments and orders), owned by the user the API
# runs as: a new named volume mounted here takes this owner. Without it Docker creates the volume
# as root and every write there fails with EACCES. A volume created before this needs one
# `chown 1000:1000` of its directory on the host (docs/launch.md). The market agent's state
# (/var/lib/eigenbeleg-market) the same way.
RUN mkdir -p /var/lib/eigenbeleg && chown node:node /var/lib/eigenbeleg && chmod 700 /var/lib/eigenbeleg
RUN mkdir -p /var/lib/eigenbeleg-market && chown node:node /var/lib/eigenbeleg-market && chmod 700 /var/lib/eigenbeleg-market

USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT}/health" >/dev/null || exit 1
CMD ["node", "apps/api/src/server.js"]
