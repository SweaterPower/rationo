FROM node:22-alpine

# ── Install workspace dependencies ──
# Only copy manifest files so Docker layer caching is preserved
WORKDIR /app
COPY package.json package-lock.json turbo.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
COPY packages/database/package.json packages/database/
RUN npm ci --include-workspace-root

# Dev: source code is mounted at runtime via volume.
# node_modules preserved from image via anonymous volume (configured in compose.yaml).
EXPOSE 3000 3001

CMD ["sh"]
