-- 0032: where a publisher's catalogue and the document itself disagree (library plan step 13).
--
-- The eSCR loader reads the citation and date each official PDF prints on its first page and compares them with the
-- catalogue entry it was found by (the catalogue gave 2024 INSC 4354 for a judgment whose PDF prints 2024 INSC 435).
-- A typeset PDF is the report itself, so its value is used; a scan's text was read by a machine, so the catalogue's
-- is kept. Either way the disagreement is kept here for the library editor, and the judgment stays "not yet reviewed"
-- (finishSource holds back a source with an open check) until she approves it, which confirms the value used.

create table metadata_checks (
  id uuid primary key default gen_random_uuid(),
  college_id uuid not null default global_college() references colleges(id),
  source_id uuid not null references sources(id) on delete cascade,
  field text not null check (field in ('neutral_citation', 'scr_citation', 'decided_on')),
  -- Who said what: the catalogue's entry, the document's own printing, and which of the two the library recorded.
  catalogue text not null,
  document text not null,
  used text not null check (used in ('catalogue', 'document')),
  verdict text not null default 'open' check (verdict in ('open', 'confirmed')),
  load_run_id uuid references ingest_runs(id) on delete set null,
  found_at timestamptz not null default now(),
  decided_by uuid references users(id) on delete set null,
  decided_at timestamptz,
  unique (source_id, field)
);
create index metadata_checks_open on metadata_checks (source_id) where verdict = 'open';

alter table metadata_checks enable row level security;
alter table metadata_checks force row level security;
grant select, update on metadata_checks to nyaai_app;
create policy checks_editor_read on metadata_checks for select to nyaai_app
  using (app_role() in ('admin', 'library_editor'));
create policy checks_editor_answer on metadata_checks for update to nyaai_app
  using (app_role() = 'library_editor') with check (app_role() = 'library_editor');
create policy checks_library on metadata_checks for all to nyaai_library using (true) with check (true);
create policy owner_all on metadata_checks to nyaai_owner using (true) with check (true);
