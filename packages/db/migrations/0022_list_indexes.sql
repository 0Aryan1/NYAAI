-- Lists page by keyset (the last row's sort values), never by offset: each list's ORDER BY has an index that matches
-- it, so a page costs the same at row 50 and row 50,000 (docs/api.md, "Lists"). Each order ends in id.

-- Library gaps: most teachers, then most asks, then most recent (0004's index lacked asks and id).
drop index if exists library_gaps_open;
create index library_gaps_page on library_gaps (college_id, state, teachers desc, asks desc, last_seen_at desc, id desc);

-- Wrong-fact reports: open ones oldest first, answered ones newest first.
create index reports_page on reports (status, created_at, id);

-- A teacher's research runs and notes: newest first.
create index research_runs_page on research_runs (owner_id, created_at desc, id desc);
create index uploads_page on uploads (owner_id, created_at desc, id desc);

-- A teacher's courses: oldest first (the order she made them).
create index courses_page on courses (owner_id, created_at, id);

-- Old → new law rows: newest first; the unsigned ones counted apart.
create index law_mappings_page on law_mappings (created_at desc, id desc);
create index law_mappings_unsigned on law_mappings (created_at desc, id desc) where reviewed_at is null;

-- Judgments and law texts by title (the editor's desks); topics by subject and name.
create index sources_page on sources (type, visibility, title, id);
create index legal_concepts_page on legal_concepts (subject, name, id);

-- "Is there an open review item for this source?" is asked once per row of the editor's lists.
create index review_queue_ref on review_queue (ref_id, kind, state);

-- The whole section numbers an Act is missing between 1 and its last (a reading fault, or sections printed only in a
-- footnote). Kept on the source when it is read, so the law-texts list can filter "to check" in SQL and page it.
alter table sources add column missing_sections int[] not null default '{}';
update sources s
   set missing_sections = coalesce((
     select array_agg(g order by g)
       from generate_series(1, (select max(substring(k.section from '^\d+')::int)
                                  from chunks k where k.source_id = s.id and k.parent_id is null)) g
      where not exists (select 1 from chunks k
                         where k.source_id = s.id and k.parent_id is null
                           and substring(k.section from '^\d+')::int = g)), '{}')
 where s.type = 'act';
