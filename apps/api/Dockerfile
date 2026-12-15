FROM node:24-bookworm-slim AS build

WORKDIR /workspace
RUN corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
RUN pnpm install --frozen-lockfile --ignore-scripts --filter @helpdesk/api...

COPY apps/api apps/api
RUN pnpm --filter @helpdesk/api build
RUN pnpm --filter @helpdesk/api --prod deploy --legacy /prod/api
RUN test -f /prod/api/dist/main.js \
  && test -f /prod/api/migrations/001_initial_schema.sql

FROM node:24-bookworm-slim AS runtime

ENV NODE_ENV=production
WORKDIR /app/apps/api

COPY --from=build --chown=node:node /prod/api/ ./
RUN mkdir -p /var/lib/helpdesk/backup-status /var/lib/helpdesk/attachments \
  && chown -R node:node /var/lib/helpdesk

USER node
EXPOSE 3000
CMD ["node", "dist/main.js"]
