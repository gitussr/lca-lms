# LCA LMS production images. Build context: the repo root.
#   target `api`: Fastify API, also runs migrations and the first-admin seed
#   target `web`: Caddy with the built frontend, HTTPS, and the /api proxy
# Normally built by ./lms.sh deploy (see README.md in this folder).

FROM node:22-bookworm-slim AS manifests
WORKDIR /app
COPY package.json package-lock.json ./
COPY backend/package.json backend/
COPY frontend/package.json frontend/

FROM manifests AS build
RUN npm ci --no-audit --no-fund
COPY backend backend
COPY frontend frontend
RUN npm run build

FROM manifests AS api-deps
RUN npm ci --omit=dev --workspace @lca-lms/backend --no-audit --no-fund

FROM node:22-bookworm-slim AS api
ENV NODE_ENV=production
WORKDIR /app/backend
# Whole folder: npm may also place packages in backend/node_modules.
COPY --from=api-deps /app /app
COPY --from=build /app/backend/dist dist
COPY backend/migrations migrations
# The `videos` volume takes its owner from this folder.
RUN mkdir -p /data/videos && chown node:node /data/videos
USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/v1/health/ready').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "dist/server.js"]

FROM caddy:2-alpine AS web
COPY infra/production/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/frontend/dist /srv
