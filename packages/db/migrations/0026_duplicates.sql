-- 0026: the duplicate check across the whole library (library plan step 6; decision 2026-12-29 in docs/memory.md).
--
-- 0012 checks one Kanoon judgment against the library before it is downloaded. This records every pair of works the
-- library may hold twice, found by a sweep over all sources and after every load, and the editor's answer, so a pair
-- she has called "different" is never asked again. A pair is never merged by code: the newer or weaker copy gets
-- sources.maybe_same_as (the question on the review screen) and the editor decides.
--
-- What found the pair (signals):
--   same_file           the same original file (sources.content_hash or a kept copy's hash)
--   same_text           at least half of the shorter work's paragraphs are word for word in the other
--   same_citation       a shared law-report citation (AIR, SCR, SCC, SCALE, neutral) or identifier
--   same_parties_date   judgments: the same parties, decided the same day, courts not different
--   same_parties        judgments: the same parties, another or unknown date (the Kanoon lookup's "maybe", 0012)
--   same_act            laws: the same name and year, or a second Constitution
--   same_title_date     other works: the same title and date
--   editor              no signal recorded; the editor answered a question asked before this table existed

-- Paragraph text compared without case or spacing. Only paragraphs of at least 80 characters count: headings and
-- "ORDER" lines are in every judgment.
create function text_key(t text) returns text language sql immutable parallel safe
  as $$ select md5(lower(regexp_replace(t, '\s+', ' ', 'g'))) $$;
create index chunks_text_key on chunks (text_key(text)) where length(text) >= 80;

create table duplicate_pairs (
  id uuid primary key default gen_random_uuid(),
  college_id uuid not null default global_college() references colleges(id),
  -- The copy to keep (live before provisional, official before not, older first) and the one asked about.
  keep_id uuid not null references sources(id) on delete cascade,
  other_id uuid not null references sources(id) on delete cascade,
  signals text[] not null check (signals <@ array['same_file', 'same_text', 'same_citation', 'same_parties_date',
                                                  'same_parties', 'same_act', 'same_title_date', 'editor']),
  -- same_text: the share of the shorter work's paragraphs found in the other (0–1).
  overlap numeric(4, 3),
  verdict text not null default 'open' check (verdict in ('open', 'same', 'different')),
  found_at timestamptz not null default now(),
  decided_by uuid references users(id) on delete set null,
  decided_at timestamptz,
  check (keep_id <> other_id)
);
create unique index duplicate_pairs_pair on duplicate_pairs (least(keep_id, other_id), greatest(keep_id, other_id));
create index duplicate_pairs_other on duplicate_pairs (other_id) where verdict = 'open';

alter table duplicate_pairs enable row level security;
alter table duplicate_pairs force row level security;
grant select, insert, update on duplicate_pairs to nyaai_app;
create policy pairs_editor_read on duplicate_pairs for select to nyaai_app
  using (app_role() in ('admin', 'library_editor'));
create policy pairs_editor_add on duplicate_pairs for insert to nyaai_app with check (app_role() = 'library_editor');
create policy pairs_editor_answer on duplicate_pairs for update to nyaai_app
  using (app_role() = 'library_editor') with check (app_role() = 'library_editor');
create policy pairs_library on duplicate_pairs for all to nyaai_library using (true) with check (true);
create policy owner_all on duplicate_pairs to nyaai_owner using (true) with check (true);

-- Questions already open (asked by the Kanoon lookup) become pairs, so their answers are kept too.
insert into duplicate_pairs (keep_id, other_id, signals)
select maybe_same_as, id, '{same_parties}' from sources where maybe_same_as is not null and maybe_same_as <> id
on conflict do nothing;
