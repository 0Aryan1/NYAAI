-- 0030: library AI jobs sent as batches (library plan step 10; docs/memory.md).
--
-- Jobs that can wait (labelling the paragraphs of a load) go to Claude's Message Batches API at half price. A batch
-- can take up to 24 hours, so what was sent is kept here: the batch, and each request with the units it covers, so
-- the results are applied to exactly those units when they arrive, after a restart too, and a unit already waiting
-- in a batch is not sent twice. Voyage batches are not used yet: its free tokens do not cover them.
create table ai_batches (
  id uuid primary key default gen_random_uuid(),
  college_id uuid not null default global_college() references colleges(id),
  provider text not null check (provider in ('anthropic', 'voyage')),
  external_id text not null unique,
  prompt_id text not null,
  prompt_version text not null,
  model text not null,
  status text not null default 'submitted' check (status in ('submitted', 'applied', 'failed')),
  requests int not null,
  succeeded int not null default 0,
  failed int not null default 0,
  cost_micro_usd bigint not null default 0,
  submitted_at timestamptz not null default now(),
  applied_at timestamptz,
  load_run_id uuid references ingest_runs(id) on delete set null,
  note text
);

create table ai_batch_items (
  batch_id uuid not null references ai_batches(id) on delete cascade,
  custom_id text not null,
  -- The units (chunks) this request asks about: a result can change only these.
  refs uuid[] not null,
  status text not null default 'pending' check (status in ('pending', 'applied', 'failed')),
  detail text,
  primary key (batch_id, custom_id)
);
create index ai_batch_items_pending on ai_batch_items using gin (refs) where status = 'pending';

alter table ai_batches enable row level security;
alter table ai_batches force row level security;
alter table ai_batch_items enable row level security;
alter table ai_batch_items force row level security;
create policy batches_editor on ai_batches for select to nyaai_app using (app_role() in ('admin', 'library_editor'));
create policy batches_library on ai_batches for all to nyaai_library using (true) with check (true);
create policy owner_all on ai_batches to nyaai_owner using (true) with check (true);
create policy batch_items_editor on ai_batch_items for select to nyaai_app using (app_role() in ('admin', 'library_editor'));
create policy batch_items_library on ai_batch_items for all to nyaai_library using (true) with check (true);
create policy owner_all on ai_batch_items to nyaai_owner using (true) with check (true);
