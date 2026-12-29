-- 0025: the library's standard format (docs/library-format.md; step 5 of the library plan in docs/tasks.md).
--
-- Additive only: today's tables stay (search, the checks, citations and re-checks point at their ids). Works
-- (`sources`) gain what they may prove (`authority`), a main date of any kind, the decision kind, subjects, the scope
-- their licence allows, the kind of text in use, per-type details and the load that wrote them. Copies gain where the
-- file came through, its text kind and quality, and its rights. Units (`chunks`) gain a stable key, the part of a
-- judgment they belong to and, for debates, the speaker. New tables: identifiers, links between works, and loads.
--
-- New rows need no change in the code that writes them: triggers fill authority, scope, text kind, the main date of
-- a judgment and a judgment unit's part when the writer leaves them empty, and keep them in step when the fields they
-- come from change. A value written explicitly always wins.

-- What a work may prove (docs/library-format.md, "Authority"). The checks use it from step 9.
create type source_authority as enum (
  'law', 'binding_precedent', 'precedent', 'foreign_precedent', 'guidance',
  'interpretive_aid', 'opinion', 'own_material', 'not_evidence'
);
-- What the licence of the copy in use allows. NYAAI is not used commercially (owner, 2026-12-29), so teachers see
-- any, non_commercial and testing_only (the last labelled "permission pending"); blocked is never shown.
create type use_scope as enum ('any', 'non_commercial', 'testing_only', 'blocked');
-- How the text in use was made: typeset, the court's own machine-read layer on a scan, our OCR, a web page, typed.
create type text_origin as enum ('born_digital', 'official_text_layer', 'our_ocr', 'html', 'typed');

-- Loads (built in step 12): every run of an adapter, what it did, what it cost.
create table ingest_runs (
  id uuid primary key default gen_random_uuid(),
  adapter text not null,                       -- 'escr', 'india_code', 'kanoon', 'judgment_pdf', …
  adapter_version text not null,
  args jsonb not null default '{}',
  status text not null default 'running' check (status in ('running', 'done', 'partial', 'failed')),
  counts jsonb not null default '{}',          -- {"read": 782, "loaded": 780, "skipped": 2, …}
  errors jsonb not null default '[]',
  cost_micro_usd bigint not null default 0,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);

-- Works.
alter table sources
  add column authority source_authority,
  add column work_key text,
  add column dated_on date,
  add column date_kind text check (date_kind in ('decided', 'assented', 'in_force', 'published', 'sitting', 'notified', 'as_on')),
  add column decision_kind text check (decision_kind in ('judgment', 'order', 'reference_answered', 'procedural')),
  add column reportable boolean,
  add column subjects text[] not null default '{}',
  add column use_scope use_scope,
  add column text_origin text_origin,
  add column details jsonb not null default '{}',
  add column load_run_id uuid references ingest_runs(id) on delete set null;
create unique index sources_work_key on sources (work_key) where work_key is not null;
create index sources_authority on sources (authority, use_scope);
create index sources_subjects on sources using gin (subjects);
create index sources_dated on sources (type, dated_on);

-- Copies.
alter table source_copies
  add column via text,                         -- the mirror the file came through, e.g. 'aws:indian-supreme-court-judgments'
  add column text_origin text_origin,
  add column text_quality numeric(4,3),        -- 0–1; share of words in an English word list (null: not measured)
  add column licence text,                     -- 'cc-by-4.0', 'gov-reuse-with-credit', 'permission-needed', … (step 8)
  add column credit text,                      -- the exact words shown with the source
  add column use_scope use_scope,
  add column may_store boolean not null default true,
  add column may_adapt boolean not null default true,
  add column permission_ref text,
  add column licence_evidence text,            -- where the licence was read: a URL or the stored file
  add column licence_checked_at timestamptz,
  add column fetched_at timestamptz,
  add column load_run_id uuid references ingest_runs(id) on delete set null;

-- Units.
alter table chunks drop constraint chunks_kind_check;
alter table chunks add constraint chunks_kind_check check (kind in (
  'section', 'subsection', 'article', 'clause', 'paragraph', 'paragraph_block', 'heading_block', 'slide', 'headnote',
  'record', 'speech', 'report_paragraph', 'paper_paragraph', 'schedule', 'form'));
alter table chunks
  add column unit_key text,                    -- work_key + structure path; versions of a law unit share it (step 7)
  add column part text check (part in ('judgment', 'editorial', 'record')),
  add column speaker text,
  add column changed_by uuid references sources(id) on delete set null;   -- the amending Act behind this version
create index chunks_unit_key on chunks (unit_key, valid_from) where unit_key is not null;

-- Identifiers: every name a work is known by (step 7). A value held by two works never merges them: it sets
-- sources.maybe_same_as for the editor.
create table source_identifiers (
  id uuid primary key default gen_random_uuid(),
  college_id uuid not null,
  source_id uuid not null references sources(id) on delete cascade,
  scheme text not null check (scheme in ('neutral', 'scr', 'scc', 'air', 'other_report', 'cnr', 'case_no', 'act_no',
                                         'lci_report', 'doi', 'kanoon_tid', 'escr_path', 'gazette')),
  value text not null,                         -- as printed
  normalized text not null,                    -- one function in packages/legal
  is_primary boolean not null default false,
  created_at timestamptz not null default now(),
  unique (source_id, scheme, normalized)
);
create index source_identifiers_lookup on source_identifiers (scheme, normalized);

-- Links between works (step 19). printed_treatment is the editors' word ("referred to"), a hint only: a case's
-- status still comes from case_treatments, confirmed by the expert.
create table source_links (
  id uuid primary key default gen_random_uuid(),
  college_id uuid not null,
  from_source uuid not null references sources(id) on delete cascade,
  from_chunk uuid references chunks(id) on delete set null,
  to_source uuid references sources(id) on delete set null,   -- null until the cited work is in the library
  to_text text not null,                                     -- the reference as printed
  kind text not null check (kind in ('cites', 'applies', 'amends', 'inserts', 'substitutes', 'omits', 'repeals',
                                     'appeal_from', 'connected_with', 'draft_of')),
  printed_treatment text,
  found_by text not null check (found_by in ('editorial', 'code', 'ai', 'editor')),
  confirmed_by uuid, confirmed_at timestamptz, rejected_at timestamptz,
  created_at timestamptz not null default now()
);
create index source_links_from on source_links (from_source, kind);
create index source_links_to on source_links (to_source, kind) where to_source is not null;

-- Library data like source_copies: everyone signed in reads; only the ingestion role writes; the owner copies it.
alter table source_identifiers enable row level security;
alter table source_identifiers force row level security;
alter table source_links enable row level security;
alter table source_links force row level security;
alter table ingest_runs enable row level security;
alter table ingest_runs force row level security;
create policy identifiers_read on source_identifiers for select to nyaai_app, nyaai_worker using (app_user() is not null);
create policy identifiers_library on source_identifiers for all to nyaai_library using (true) with check (true);
create policy links_read on source_links for select to nyaai_app, nyaai_worker using (app_user() is not null);
create policy links_library on source_links for all to nyaai_library using (true) with check (true);
create policy runs_editor on ingest_runs for select to nyaai_app using (app_role() in ('admin', 'library_editor'));
create policy runs_library on ingest_runs for all to nyaai_library using (true) with check (true);
create policy owner_all on source_identifiers to nyaai_owner using (true) with check (true);
create policy owner_all on source_links to nyaai_owner using (true) with check (true);
create policy owner_all on ingest_runs to nyaai_owner using (true) with check (true);
-- 0007 gave source_copies no owner policy, so `pnpm library:copy` (run as the owner) read none of its rows and the
-- pilot never received the official copies.
create policy owner_all on source_copies to nyaai_owner using (true) with check (true);

-- Defaults, as pure functions of the fields they come from.
create function library_authority(t source_type, level text, juris text) returns source_authority
language sql immutable as $$
  select case
    when t in ('act', 'constitution', 'rule', 'regulation', 'amending_act', 'notification') then 'law'
    when t = 'circular' then 'guidance'
    when t = 'judgment' and (level = 'foreign' or coalesce(juris, 'IN') <> 'IN') then 'foreign_precedent'
    when t = 'judgment' and level = 'supreme_court' then 'binding_precedent'
    when t = 'judgment' then 'precedent'
    when t in ('debate', 'law_commission_report', 'committee_report') then 'interpretive_aid'
    when t in ('paper', 'reading') then 'opinion'
    when t in ('teacher_note', 'teacher_slides') then 'own_material'
    else 'not_evidence'                                        -- news, web
  end::source_authority
$$;

-- Until permission is recorded (step 8), material whose owner asks for it is testing only.
create function library_use_scope(o source_origin) returns use_scope
language sql immutable as $$
  select case when o in ('law_commission', 'lok_sabha', 'publisher') then 'testing_only' else 'any' end::use_scope
$$;

create function library_text_origin(o source_origin, is_scanned boolean) returns text_origin
language sql immutable as $$
  select case
    when is_scanned and o in ('court_site', 'escr', 'ecourts', 'nclt', 'nclat') then 'official_text_layer'
    when is_scanned then 'our_ocr'
    when o in ('indian_kanoon', 'perplexity') then 'html'
    else 'born_digital'
  end::text_origin
$$;

create function sources_fill_format() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    new.authority   := coalesce(new.authority, library_authority(new.type, new.court_level, new.jurisdiction));
    new.use_scope   := coalesce(new.use_scope, library_use_scope(new.origin));
    new.text_origin := coalesce(new.text_origin, library_text_origin(new.origin, new.scanned));
  else
    if new.authority is not distinct from old.authority
       and (new.type, new.court_level, new.jurisdiction) is distinct from (old.type, old.court_level, old.jurisdiction) then
      new.authority := library_authority(new.type, new.court_level, new.jurisdiction);
    end if;
    if new.text_origin is not distinct from old.text_origin
       and (new.origin, new.scanned) is distinct from (old.origin, old.scanned) then
      new.text_origin := library_text_origin(new.origin, new.scanned);
    end if;
    if new.use_scope is not distinct from old.use_scope and new.origin is distinct from old.origin then
      new.use_scope := library_use_scope(new.origin);
    end if;
  end if;
  -- A judgment's main date is its decision date.
  if new.type = 'judgment' and new.decided_on is not null
     and (tg_op = 'INSERT' or new.decided_on is distinct from old.decided_on or new.dated_on is null) then
    new.dated_on := new.decided_on;
    new.date_kind := 'decided';
  end if;
  return new;
end $$;
create trigger sources_fill_format before insert or update on sources
  for each row execute function sources_fill_format();

create function source_copies_fill_format() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    new.text_origin := coalesce(new.text_origin, library_text_origin(new.origin, new.scanned));
  elsif new.text_origin is not distinct from old.text_origin
        and (new.origin, new.scanned) is distinct from (old.origin, old.scanned) then
    new.text_origin := library_text_origin(new.origin, new.scanned);
  end if;
  return new;
end $$;
create trigger source_copies_fill_format before insert or update on source_copies
  for each row execute function source_copies_fill_format();

-- A judgment unit's part: headnotes are the editors' words, record units the case record, the rest the court's.
create function chunks_fill_format() returns trigger language plpgsql as $$
begin
  if new.source_type = 'judgment' and new.part is null then
    new.part := case new.kind when 'headnote' then 'editorial' when 'record' then 'record' else 'judgment' end;
  end if;
  return new;
end $$;
create trigger chunks_fill_format before insert or update of kind, part, source_type on chunks
  for each row execute function chunks_fill_format();

-- Today's library onto the format.
-- The Constitution was read from the Legislative Department's PDF (as on 10 September 2026), not India Code.
update sources set origin = 'legislative_dept', dated_on = date '2026-09-10', date_kind = 'as_on',
                   details = jsonb_build_object('asOn', '2026-09-10')
 where type = 'constitution' and origin = 'india_code' and title like '%10 September 2026%';
update sources set authority = library_authority(type, court_level, jurisdiction),
                   use_scope = library_use_scope(origin),
                   text_origin = library_text_origin(origin, scanned)
 where authority is null;
update sources set dated_on = decided_on, date_kind = 'decided' where type = 'judgment' and decided_on is not null;
-- Every judgment held today was chosen as a leading case; those from the Supreme Court Reports are reportable.
update sources set decision_kind = 'judgment' where type = 'judgment';
update sources set reportable = true where type = 'judgment' and origin = 'court_site' and court_level = 'supreme_court';
-- Subjects from the topics each work is linked to (ADR, Property, …); the Constitution is constitutional law.
update sources s set subjects = sub.subjects
  from (select l.source_id, array_agg(distinct lower(c.subject) order by lower(c.subject)) as subjects
          from concept_links l join legal_concepts c on c.id = l.concept_id group by l.source_id) sub
 where sub.source_id = s.id;
update sources set subjects = array(select distinct unnest(subjects || array['constitutional']))
 where type = 'constitution';
update source_copies set text_origin = library_text_origin(origin, scanned) where text_origin is null;
update chunks set part = case kind when 'headnote' then 'editorial' when 'record' then 'record' else 'judgment' end
 where source_type = 'judgment' and part is null;

alter table sources alter column authority set not null,
                    alter column use_scope set not null,
                    alter column text_origin set not null;
alter table source_copies alter column text_origin set not null;
