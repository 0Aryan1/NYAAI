-- References without an index make every delete of what they point at read the whole referring table. Harmless when
-- the library was small; since step 17 (260,000 paragraphs, 3.2 GB) deleting one judgment read every paragraph for
-- chunks.changed_by, and the citation map (0038) added two more (to_unit, load_run_id over 100,000+ links). Tests
-- that clean up after themselves timed out. Every reference to chunks, sources and ingest_runs is now indexed.
create index source_links_to_unit on source_links (to_unit) where to_unit is not null;
create index source_links_load_run on source_links (load_run_id) where load_run_id is not null;
create index chunks_changed_by on chunks (changed_by) where changed_by is not null;
create index sources_load_run on sources (load_run_id) where load_run_id is not null;
create index sources_maybe_same_as on sources (maybe_same_as) where maybe_same_as is not null;
create index concept_links_source on concept_links (source_id);
create index case_treatments_citing on case_treatments (citing_source_id) where citing_source_id is not null;
create index duplicate_pairs_keep on duplicate_pairs (keep_id) where keep_id is not null;
create index source_copies_load_run on source_copies (load_run_id) where load_run_id is not null;
create index ai_batches_load_run on ai_batches (load_run_id) where load_run_id is not null;
create index metadata_checks_load_run on metadata_checks (load_run_id) where load_run_id is not null;
create index ingest_runs_retry_of on ingest_runs (retry_of) where retry_of is not null;
