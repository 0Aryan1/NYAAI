# NYAAI

A source-checked law-lecture generator, piloted at CNLU Patna. A teacher picks a topic; NYAAI plans the lecture, finds the Acts and judgments in its library, writes slides with speaker notes, and checks every statement against the exact words of its source. A line that cannot be supported is never hidden: it is marked yellow ("please verify") or grey ("case status not verified"), in the Studio and in every export.

The rest of the product grows around that promise: Explore (a topic's key sections and leading cases), Research (a short brief from the library only, every line checked), course plans that recap the last class, a teacher's own notes, and a library team who review judgments, sign old-to-new criminal-law mappings and answer wrong-fact reports.

## How it works

```
Browser (React) ──HTTPS / live events──▶ API (Express) ──queue──▶ Redis (BullMQ) ──▶ Worker
                                           │                                          │
                                           └────── PostgreSQL + pgvector ◀────────────┘   (the truth)
                                                   File storage (S3-compatible)
Outside services, called through one service each: Claude (write and check), Voyage (search),
Indian Kanoon and official law sites (sources), Perplexity (looking up gaps).
```

- **A lecture build** is a queued job: plan → for each part, search the library and write → run the ten checks (C1–C10) on every line → check coverage of what the cited sections contain. The web app follows it live.
- **Row-level security** in Postgres keeps each college's and each teacher's data apart; every request runs in the user's own transaction.
- **The contract** between web and server is one set of zod schemas (`packages/shared`): both sides parse every request and answer with them.

More: [docs/architecture.md](docs/architecture.md) (the system and the rules each layer follows), [docs/api.md](docs/api.md) (every endpoint), [docs/conventions.md](docs/conventions.md) (names and folders), and the specs in [docs/specs](docs/specs) (BRD, HLD, LLD).

## Getting started

Needs Node 22 (`.nvmrc`), pnpm 12 and Docker.

```sh
pnpm install
cp .env.example .env          # then fill in the keys you have (see below)
pnpm db:up                    # Postgres :54329, Redis :63799, S3 (SeaweedFS) :19000
pnpm db:migrate               # apply packages/db/migrations
pnpm db:seed                  # dev colleges and 4 dev accounts
pnpm dev                      # web http://localhost:5173, API http://localhost:4000/api/v1, worker
```

Sign in with a dev account (`DEV_LOGIN=true`, development only): `teacher.a@cnlu.ac.in`, `teacher.b@cnlu.ac.in`, `editor@cnlu.ac.in` (library editor) or `admin@cnlu.ac.in`.

The library starts empty. Load a statute with `pnpm ingest:source --file <pdf> --act "<name>" --year <yyyy>`; judgments come from Indian Kanoon lookups or the library editor's uploads.

### Settings

Every setting is listed, with its default, in [`.env.example`](.env.example) and checked at start-up by `apps/server/src/config.ts` (a missing or invalid value stops the server with a plain message). The ones you need to fill in:

| Variable                                                       | For                                                                                                               |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `ANTHROPIC_API_KEY`                                            | writing and checking (Claude)                                                                                     |
| `VOYAGE_API_KEY`                                               | search (embeddings and reranking)                                                                                 |
| `INDIAN_KANOON_TOKEN`                                          | judgments from Indian Kanoon                                                                                      |
| `PERPLEXITY_API_KEY`                                           | looking up library gaps on official websites (optional)                                                           |
| `ALLOWED_EMAILS` (and `LIBRARY_EDITOR_EMAILS`, `ADMIN_EMAILS`) | who may sign in with any Google account, and their role (or `ALLOWED_EMAIL_DOMAINS` for a college's own accounts) |
| `SESSION_SECRET`, `CSRF_SECRET`                                | sign-in cookies (any long random strings locally)                                                                 |

`.env` is never committed, and keys live nowhere else.

## Commands

| Command                               | Does                                                                                                                                                  |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm dev`                            | web, API and worker, reloading on change                                                                                                              |
| `pnpm --filter @nyaai/server build`   | the server's production build (`dist/`); `start` runs the API and worker in one process with plain node (see `apps/server/README.md`)                 |
| `pnpm lint`                           | ESLint and the Prettier check (`pnpm format` fixes formatting)                                                                                        |
| `pnpm typecheck`                      | TypeScript in every package                                                                                                                           |
| `pnpm test`                           | unit and integration tests in every package (integration tests need `pnpm db:up`)                                                                     |
| `pnpm --filter @nyaai/web e2e`        | the browser journeys (Playwright, with accessibility scans; fake AI, no cost)                                                                         |
| `pnpm db:up` / `pnpm db:down`         | start or stop Postgres, Redis and S3                                                                                                                  |
| `pnpm db:migrate`                     | apply new migrations (as `nyaai_owner`)                                                                                                               |
| `pnpm db:roles`                       | a hosted database's app roles, extensions and grants, before its first migrate (the pilot's Neon; see `docs/deploy.md`)                               |
| `pnpm library:copy --to-env <file>`   | copy the shared library (rows and stored files) to another database and bucket, e.g. the pilot's; `--dry` counts only                                 |
| `pnpm db:seed`                        | dev colleges and accounts (development only)                                                                                                          |
| `pnpm db:reset`                       | wipe the local data, migrate and seed again                                                                                                           |
| `pnpm --filter @nyaai/db schema:pull` | regenerate the Drizzle types from the live schema                                                                                                     |
| `pnpm ingest:source`                  | load a statute into the shared library                                                                                                                |
| `pnpm library`                        | library maintenance: finish processing, load from Kanoon, list and look up gaps, reload an Act (usage at the top of `apps/server/scripts/library.ts`) |
| `pnpm eval:retrieval`                 | the retrieval accuracy test ([eval/README.md](eval/README.md))                                                                                        |

CI (`.github/workflows/ci.yml`) runs install, lint, typecheck, migrations on a fresh database, and the tests, on every push to `main` and every pull request.

## Folders

```
apps/web            the React app: screens by feature, the API client, shared components
apps/server         the API and the worker (same code, two entry points), routes, services, jobs
packages/shared     zod schemas: the API contract and the error codes
packages/db         SQL migrations, row-level security, the Drizzle schema, seeds
packages/legal      reading Acts and judgments: structure, citations, case names (pure, no I/O)
packages/checker-rules  the code checks on each line and the coverage rules (pure)
packages/prompts    the prompts, each with an id and a version
packages/ui         design tokens (colours, type, spacing) shared by the web app
eval/               accuracy question sets
infra/              local Docker setup (Postgres, Redis, S3); aws/: the pilot's server (compose, Caddy, setup and deploy)
docs/               architecture, API, conventions, rules, tasks, decisions; specs/ holds the BRD, HLD and LLD
```

Each app and package has a README of its own.

## Rules that do not bend

From [docs/rules.md](docs/rules.md):

- **No unchecked line is saved or exported without a flag.**
- **Each outside SDK is imported by one service only** (the "one door"; a lint rule enforces it).
- **Keys live only in `.env`**, which is never committed.
- **Nothing is the AI's memory:** Claude writes only from the sources it is given, and a case is "good law" only when a law expert confirmed it.
