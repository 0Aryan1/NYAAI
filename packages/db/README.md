# @nyaai/db

The database: SQL migrations, row-level security, the Drizzle types and the seeds. PostgreSQL 17 with pgvector.

```
migrations/      NNNN_name.sql, applied in order by `pnpm db:migrate` as nyaai_owner; never edited once applied
src/index.ts     createPool, withTenant (a transaction as one user, so row-level security applies), ownerDatabaseUrl
src/schema/      Drizzle types generated from the live schema (`pnpm --filter @nyaai/db schema:pull`)
scripts/         migrate, seed, fix-schema
seeds/           dev.sql (colleges and 4 dev accounts), concept and course-pack drafts
test/            rls.test.ts: one college or teacher never sees another's rows (needs `pnpm db:up`)
```

## Roles

| Role            | Used by                | May                                               |
| --------------- | ---------------------- | ------------------------------------------------- |
| `nyaai_owner`   | migrations             | everything (owns the tables)                      |
| `nyaai_app`     | the API                | what row-level security allows the signed-in user |
| `nyaai_worker`  | jobs                   | the same, as the user a job acts for              |
| `nyaai_library` | library jobs and tools | write the shared library                          |

The roles are created by `infra/postgres/init/00-roles.sql`. `pnpm db:seed` refuses to run unless `NODE_ENV=development`.
