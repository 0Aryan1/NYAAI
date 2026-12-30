-- 0037: each paragraph's duplicate-check key is computed once, when the paragraph is written, and kept
-- (decision 2026-12-30, docs/memory.md). The duplicate check compares paragraphs by `text_key(text)` (0026: case and
-- spacing ignored, md5). Computed from the text at every check, it cost 18.6 s for one judgment and 16 s for the whole
-- library once the library held 260,000 paragraphs: the planner read and hashed every paragraph instead of using the
-- expression index, whose row estimate (about 430 a key; usually 1) made reading everything look cheaper. A stored
-- column is read, never recomputed, and its index is used the same way at any size. Paragraphs under 80 characters
-- (headings, "ORDER") have no key, as before.

alter table chunks
  add column para_key text generated always as (case when length(text) >= 80 then text_key(text) end) stored;

drop index if exists chunks_text_key;
create index chunks_para_key on chunks (para_key) where para_key is not null;
analyze chunks;
