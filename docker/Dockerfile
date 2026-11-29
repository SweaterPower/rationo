FROM node:22-alpine

# ── Install workspace dependencies ──
# Only copy manifest files so Docker layer caching is preserved
WORKDIR /app
COPY package.json package-lock.json turbo.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
COPY packages/database/package.json packages/database/
COPY packages/mcp/package.json packages/mcp/
# NOTE: a `packages/*/package.json` wildcard cannot replace these lines — Docker
# COPY flattens multi-source globs to the destination basename. Keep one line
# per workspace package.
RUN npm ci --include-workspace-root

# Dev: source code is mounted at runtime via volume.
# node_modules preserved from image via anonymous volume (configured in compose.yaml).
# The workspace-local node_modules dirs (apps/*/node_modules) must also exist in
# the image — the bind mount of the repo over /app would otherwise hide them,
# and anonymous volumes only seed themselves from the image on first creation.
EXPOSE 3000 3001

CMD ["sh"]
