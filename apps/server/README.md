# @nyaai/server

The API and the worker. One codebase, three entry points: `src/main.api.ts` (Express, `/api/v1`), `src/main.worker.ts` (BullMQ jobs), and `src/main.all.ts` (both in one process, for a single small server such as the pilot's). All read the same settings and use the same services; `src/run.ts` starts the parts and stops them in order (the worker first).

## Folders

```
src/api/          routes, one file per area: parse the request, call a service, parse the answer
src/auth/         sign-in (Google, dev sign-in), sessions, CSRF
src/middleware/   the signed-in gate, roles, consent, rate limits, the error handler
src/services/     the work, one folder per area (build, search, coverage, research, library-edit, …)
src/jobs/         queue workers (ingest, build, research, learn, check, ops) and their helpers
src/lib/          small pure helpers (time in India, hashing, paging)
src/config.ts     every setting, checked with zod at start-up
src/errors.ts     AppError (a refusal she reads) and ExternalServiceError (an outside service failed)
scripts/          command-line tools: ingest-source, library, eval-retrieval, e2e-account
test/             unit tests; test/integration needs `pnpm db:up`
```

## Rules

- **Layers:** a route never runs SQL (sign-in and health aside) and never reaches past its service. See [docs/api.md](../../docs/api.md).
- **One door:** only `services/llm-gateway` imports the Anthropic SDK, only `services/storage` the AWS SDK, only `services/voyage` talks to Voyage, only `services/search` queries chunks. ESLint enforces it.
- **Row-level security:** every request runs in `req.db`, a transaction as the signed-in user; jobs run as the role their work needs (`nyaai_worker`, `nyaai_library`).
- **Jobs:** each has a time limit that really stops the work (`jobs/deadline.ts`, an `AbortSignal` passed down to Claude and fetch), writes a job log (`jobs/log.ts`), and is queued with `enqueueOrUndo` so no saved row waits for a job that never came. Payloads carry ids, never a teacher's words.
- **Errors:** throw `AppError(code, message)` with a plain message; an outside service's failure becomes `ExternalServiceError` and the API answers 503 "try again in a little while".

## Run and test

```sh
pnpm dev                                   # from the root: API, worker and web
pnpm --filter @nyaai/server dev:api        # the API alone (dev:worker for the worker)
pnpm --filter @nyaai/server test           # unit + integration (integration skips if the stack is down)
```

## Production build

```sh
pnpm --filter @nyaai/server build          # esbuild bundle in dist/ (our code and the workspace packages)
pnpm --filter @nyaai/server start          # node dist/main.all.js: API and worker in one process
pnpm --filter @nyaai/server start:api      # or each part alone (start:worker)
docker build -f apps/server/Dockerfile -t nyaai-server .   # the image; run with APP_ROLE=all | api | worker
docker run --rm -e DATABASE_URL_MIGRATE=… nyaai-server node scripts/migrate.js   # the migrations, from the image
E2E_BUILT=1 pnpm --filter @nyaai/web e2e   # the browser journeys against the built server
```

The bundle keeps the server's own npm dependencies external (they load from `node_modules`); only `.env` loading reads a file at start, and it is optional. Settings for hosts: `PORT` is read when `API_PORT` is not set, and `TRUST_PROXY` says how many proxies sit in front (2 behind a CDN and a reverse proxy). CI builds the server and starts it until it answers health. The build also bundles the migration runner (`dist-scripts/migrate.js`); the image holds it with the SQL files, so a host applies migrations from the image alone. The pilot's deployment (EC2 with Caddy, `infra/aws/`) is in `docs/deploy.md`; `pnpm library:copy` (`scripts/copy-library.ts`) copies the shared library there.

Tests use fakes for Claude and Voyage (`services/llm-gateway/fake.ts`, `services/voyage/fake.ts`), so they cost nothing and need no network.
