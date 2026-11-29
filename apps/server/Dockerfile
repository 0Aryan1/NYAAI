# The server image: one image, three ways to run it (HLD principle 6). Build from the repo root:
#   docker build -f apps/server/Dockerfile -t nyaai-server .
# Run with APP_ROLE=all (API and worker in one process: the pilot), api, or worker. Settings come from the environment
# (never baked in: .env is excluded by .dockerignore). Builds on x86 and Arm (no native modules).
# Migrations: docker run --rm -e DATABASE_URL_MIGRATE=… nyaai-server node scripts/migrate.js

# 1. Build: install, bundle the server (dist/), and gather its production dependencies only.
FROM node:22-slim AS build
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN npm i -g pnpm@12.21.0
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile --filter @nyaai/server...
RUN pnpm --filter @nyaai/server build
# The workspace packages are inside dist/ already; this copies the npm packages the bundle loads at run time.
RUN pnpm --filter @nyaai/server deploy --legacy --prod /out \
  && cp -r apps/server/dist /out/dist \
  && mkdir -p /out/scripts && cp apps/server/dist-scripts/migrate.js /out/scripts/migrate.js \
  && cp -r packages/db/migrations /out/migrations

# 2. Run: plain Node, the bundle and its dependencies, as an unprivileged user.
FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /out ./
USER node
EXPOSE 4000
CMD ["sh", "-c", "exec node --enable-source-maps dist/main.${APP_ROLE:-all}.js"]
