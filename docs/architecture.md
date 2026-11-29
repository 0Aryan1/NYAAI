# Architecture summary

Full detail: [HLD §2–9](specs/HLD.md), [LLD §2–8, §15, §17](specs/LLD.md). Endpoints: [api.md](api.md). Names and folders: [conventions.md](conventions.md).

## System picture

```
Browser (React SPA) ──HTTPS / SSE──▶ API (Express 5) ──enqueue──▶ Redis (BullMQ) ──▶ Worker (same code)
                                       │                                                │
                                       └──────────── PostgreSQL + pgvector ◀────────────┘   (source of truth)
                                                     Object storage (SeaweedFS locally / R2 / S3)
Outside services: Claude (Sonnet, Haiku), Voyage (embeddings, rerank), Indian Kanoon, official law sites
(India Code, e-SCR), Perplexity (gap lookups). Long work calls them from the worker; a live search or an
Explore answer calls them from the API.
```

- **3 runtime parts:** the web app, the API and the worker (one codebase, `main.api.ts` and `main.worker.ts`; `main.all.ts` runs both in one process on a single small server). Production runs the esbuild bundle (`dist/`) with plain node.
- **3 stores:** Postgres holds the truth. Redis (queues, live events) and object storage (uploaded files, exports) can be rebuilt or fetched again.
- **One door per outside service:** `services/llm-gateway` (Claude), `services/voyage`, `services/storage` (S3), `services/kanoon`, `services/web-search`; only `services/search` queries chunks. A lint rule enforces it.

## Monorepo layout

```
apps/web            React 19 + Vite + Tailwind v4 + TanStack Query + React Router
apps/server         src/{api,auth,middleware,services,jobs,lib}, main.api.ts, main.worker.ts
packages/shared     zod schemas = the API contract, error codes
packages/db         SQL migrations, row-level security, Drizzle types, seeds
packages/prompts    versioned prompts
packages/legal      Act and judgment structure, references, case names (pure)
packages/checker-rules  C1–C8 code checks, coverage (pure)
packages/ui         design tokens
eval/               retrieval question sets (gold, red-team, planted and research sets planned)
infra/              docker-compose (local); cloud set-up later
```

## Environments

| Env                    | Web              | API + worker                                             | Postgres                               | Redis                   | Files                      |
| ---------------------- | ---------------- | -------------------------------------------------------- | -------------------------------------- | ----------------------- | -------------------------- |
| Local                  | Vite dev :5173   | tsx watch :4000                                          | docker `pgvector/pgvector:pg17` :54329 | docker `redis:7` :63799 | docker SeaweedFS S3 :19000 |
| Pilot                  | Cloudflare Pages | EC2 Mumbai (one process: `main.all.ts`, the built image) | Neon                                   | Redis Cloud (free)      | R2                         |
| Production (weeks 2–4) | CloudFront       | ECS Fargate                                              | RDS                                    | ElastiCache             | S3 ap-south-1              |

Pilot request path: browser → Pages → a Pages Function on `/api/*` (adds a shared secret; the site and API share one address, so cookies and CSRF work as locally) → Caddy on EC2 (HTTPS, refuses requests without the secret) → the server. The build and Studio pages also poll while a build runs, in case the live stream is cut. Runbook: `docs/deploy.md`.

## Core flows (HLD §4)

F1 sign-in + setup · F2 ingestion · **F3 lecture build** (plan → per-part retrieve → write → C1–C10 → coverage) · F4 Explore · F5 nightly · **F6 Research** · F7 Studio edits · F8 course series · F9 add one-off · F10 style learning · F11 sharing · F12 wrong-fact reports · F13 admin.

## Data (LLD §3)

44 tables, created by the migrations in `packages/db/migrations` (23 so far, applied in order, never edited once applied). Key tables: `chunks` (text, tsv, `embedding vector(1024)`, legal labels), `citations` (claim → span → checks), `coverage_items`, `law_mappings` (+ items), `case_treatments` + view `case_status_v`.

DB roles: `nyaai_owner` (migrations), `nyaai_app` (API), `nyaai_worker` (jobs), `nyaai_library` (shared library writes). Row-level security keeps colleges and teachers apart: the API runs each request in a transaction as the signed-in user (`req.db`), jobs as the user they act for.

## Jobs (LLD §5)

Six queues, each with a time limit (settings `*_TIMEOUT_MIN`) and a job log:

| Queue      | Does                                                                                                     |
| ---------- | -------------------------------------------------------------------------------------------------------- |
| `ingest`   | load a source (Act, Kanoon judgment, uploaded PDF), a teacher's note, a syllabus's sources, a gap lookup |
| `build`    | a lecture: plan → parts → finalise                                                                       |
| `research` | a research run: plan → gather → write → check                                                            |
| `check`    | the support checks (C9, C10) on lines she changed in the Studio                                          |
| `learn`    | what a class learnt (course memory) and her writing style                                                |
| `ops`      | delete her data; re-flag lines when a signed mapping changes; daily usage roll-up                        |

## Search (LLD §7)

Exact refs + concept match → filtered vector top 50 + FTS top 50 → RRF (k=60) → Voyage rerank-2.5 → top 8 above `RERANK_MIN_SCORE` → parent expansion → S1–S8. Outcomes: `ok`, `thin` (Kanoon lookup), `not_found`.

## How the code is put together

### Layers (server)

A route parses the request, calls one service, and parses the answer with a shared schema. Services hold the SQL and the multi-step work. Jobs call services too. Nothing reaches past its layer: a route never runs SQL (sign-in and health aside), and a service never imports an outside SDK except through its one door. See [api.md](api.md) for the gates (signed in, role, CSRF, consent, rate limit).

### Errors

| Where                                                      | What happens                                                                                                                                                              |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A service refuses (not found, conflict, budget)            | `throw new AppError(code, message)`: the middleware answers the shared shape `{ error: { code, message, details, traceId } }` with the status for that code               |
| An outside service fails (Claude, Voyage, Kanoon, storage) | `ExternalServiceError`: the API answers 503 "…is not available right now. Try again in a little while."; a job counts it as an outage and is retried                      |
| The queue refuses a job                                    | `enqueueOrUndo` puts the saved row right (marks it failed, or removes it) and answers 503, so nothing waits for a job that never comes                                    |
| A job runs out of time                                     | its `AbortSignal` cancels the call in flight; the row is marked failed with a plain code (`BUILD_TIMEOUT`, …)                                                             |
| The web app gets an error                                  | `ApiRequestError` (status 0 = no connection); an action shows it with `ErrorText`, a load with `LoadError` and a retry, a page with the route error page inside the frame |

A message is always plain English for a teacher; the code is for the program.

### State (web)

- **Server state** lives in TanStack Query: one cache, keys from `queryKeys`, polling only through `refetchInterval`.
- **Lists page end to end by keyset:** the server pages, filters, searches and counts (`lib/page.ts`, an index for each list's order); the screen holds the pages loaded (`usePagedList`, an infinite query) and shows "Show more" (`ShowMore`). It never filters or counts a list itself. See [api.md](api.md), "Lists".
- **Screen state** is `useState` in the screen.
- **Two small external stores:** unsaved Studio edits (`pending-saves.ts`) and the rate-limit banner.
- **There is no Redux or Zustand.** Nothing global exists that the query cache does not already hold.
- **Logic is kept out of screens:** pure modules with tests, and hooks for flows that call the API.

### Settings

Every setting is read once, by `apps/server/src/config.ts`, and checked with zod at start-up: a missing or invalid value stops the process with a plain message, never a crash later. Defaults equal today's values; every variable is listed in `.env.example`, and a test fails if one is missing there. Keys live only in `.env`. Prices are in one table (`services/pricing`).
