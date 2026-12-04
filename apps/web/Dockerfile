FROM node:24-bookworm-slim AS build

WORKDIR /workspace
RUN corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
RUN pnpm install --frozen-lockfile --ignore-scripts --filter @helpdesk/web...

COPY apps/web apps/web
COPY scripts/check-uui-contrast.mjs scripts/copy-web-runtime-licenses.mjs scripts/
RUN pnpm --filter @helpdesk/web build

FROM nginx:1.30-alpine AS runtime

COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /workspace/apps/web/dist/ /usr/share/nginx/html/

EXPOSE 80
