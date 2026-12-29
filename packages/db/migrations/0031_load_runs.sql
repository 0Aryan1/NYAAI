-- 0031: a logbook for every load (library plan step 12; docs/memory.md).
--
-- 0025 made `ingest_runs` (one row a run of an adapter) but nothing wrote to it. A run now lists the items it was
-- asked to load (`ingest_run_items`: a Kanoon document, an Act, an eSCR judgment, a source to finish …), each with its
-- input, result, cost, time and error, so:
--   - a run that fails half-way, or stops because the process died, can be retried for the failed and unstarted items
--     only (`pnpm library runs --retry <id>`), as a new run that points at the old one (`retry_of`);
--   - the cost of each load is known (every AI or search call made for an item is added to the item and the run as
--     it happens, so a crash keeps what was spent);
--   - each run keeps a quality summary of what it wrote (works by status, units, paragraphs still "not sure", units
--     not embedded, scanned copies, Acts with missing sections, possible duplicates), for step 15's measurements.
-- A run that is "running" but has not been heard from for 30 minutes is shown as "stopped" (its process died).

alter table ingest_runs drop constraint ingest_runs_status_check;
alter table ingest_runs add constraint ingest_runs_status_check
  check (status in ('running', 'done', 'partial', 'failed', 'stopped'));
alter table ingest_runs
  add column retry_of uuid references ingest_runs(id) on delete set null,
  add column started_by text not null default 'cli' check (started_by in ('cli', 'worker')),
  add column quality jsonb not null default '{}',
  add column heartbeat_at timestamptz not null default now(),
  add column note text;
create index ingest_runs_recent on ingest_runs (started_at desc);

create table ingest_run_items (
  run_id uuid not null references ingest_runs(id) on delete cascade,
  key text not null,                              -- 'kanoon:1214064', 'act:Companies Act, 2013', 'source:<uuid>'
  seq int not null,                               -- the order the items are loaded in
  input jsonb not null default '{}',             -- what the adapter needs to load it again (a retry reads it)
  status text not null default 'pending' check (status in ('pending', 'running', 'done', 'skipped', 'failed')),
  outcome text,                                  -- the adapter's word: 'loaded', 'duplicate', 'already_held', …
  detail text,                                   -- one line for a person: "412 sections; MISSING 5, 7"
  source_ids uuid[] not null default '{}',       -- the works it wrote
  error_code text,
  error text,
  cost_micro_usd bigint not null default 0,
  started_at timestamptz,
  finished_at timestamptz,
  primary key (run_id, key)
);
create index ingest_run_items_open on ingest_run_items (run_id) where status in ('pending', 'running', 'failed');

alter table ingest_run_items enable row level security;
alter table ingest_run_items force row level security;
create policy run_items_editor on ingest_run_items for select to nyaai_app using (app_role() in ('admin', 'library_editor'));
create policy run_items_library on ingest_run_items for all to nyaai_library using (true) with check (true);
create policy owner_all on ingest_run_items to nyaai_owner using (true) with check (true);
