FROM node:24-bookworm-slim AS manifests
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/collaboration/package.json apps/collaboration/
COPY apps/web/package.json apps/web/

FROM manifests AS web
RUN npm ci
COPY apps/web apps/web
COPY packages/shared packages/shared
COPY infra/nginx/browser-security.settings.json infra/nginx/browser-security.settings.json
ENV VITE_API_BASE_URL=/backend VITE_COLLAB_WS_URL=/collab VITE_EXEC_API_URL=/api
RUN npm run build

FROM manifests AS backend
ENV NODE_ENV=production
RUN apt-get update && apt-get install -y --no-install-recommends util-linux \
    && rm -rf /var/lib/apt/lists/*
RUN npm ci --omit=dev --workspace api --workspace collaboration \
    && mkdir -p /data/collaboration \
    && chown node:node /data/collaboration
COPY apps/api/src apps/api/src
COPY apps/api/scripts apps/api/scripts
COPY mysql mysql
COPY apps/worker/src apps/worker/src
COPY packages/shared/src packages/shared/src
USER node

FROM nginx:1.28-alpine AS gateway
COPY --from=web /app/apps/web/dist /usr/share/nginx/html
COPY infra/nginx/*.conf /etc/nginx/conf.d/
