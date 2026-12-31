-- Library plan step 18: the citation map (docs/library-format.md section 7). source_links (0025) gains what a link
-- needs to be matched later, as the library grows (step 19 loads the older cases the map points to):
--  - to_ids: the cited work's identifiers, printed and normalized ([{"scheme":"scr","value":"[2020] 3 SCR 1",
--    "normalized":"2020-3-1"}]); a link is matched to a held work through source_identifiers, never by name alone;
--  - cited_name: the case's name as the report prints it, and context: the words around a citation found in the text
--    (or the paragraph the report names). One of them must agree with the held work's parties: the second key;
--  - to_key / to_unit: the unit applied or cited, by its stable key (in/constitution/art/21) and, once held, its row;
--  - unresolved: why a link is not matched yet: no identifier read, no held work has it, more than one does, the
--    names disagree, or there is no name to check. A link is matched only when both keys agree.
alter table source_links
  add column to_ids jsonb not null default '[]',
  add column cited_name text,
  add column context text,
  add column to_key text,
  add column to_unit uuid references chunks(id) on delete set null,
  add column unresolved text check (unresolved in ('no_ids', 'not_held', 'ambiguous', 'name_differs', 'no_name')),
  add column load_run_id uuid references ingest_runs(id) on delete set null;

create index source_links_to_key on source_links (to_key) where to_key is not null;
create index source_links_from_chunk on source_links (from_chunk) where from_chunk is not null;
create index source_links_ids on source_links using gin (to_ids jsonb_path_ops);
