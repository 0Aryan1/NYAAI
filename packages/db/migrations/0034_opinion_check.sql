-- 0034: two keys and self-checks for who wrote which opinion (decision 2026-12-30 in docs/memory.md).
--
-- A paragraph supports "the Court held" only if it belongs to the majority opinion (check C7). The opinion reader
-- (packages/legal judgment.ts) works from wording and can be fooled in ways no one has seen yet (in 2024 it took a
-- footnote's author, "Francisco Urbina", for a judge, and the reporter's summary for a separate opinion). So its
-- reading is now only a guess, kept in chunks.read_opinion. chunks.opinion carries it only when the reading is
-- confirmed (sources.opinions_check = 'confirmed'):
--   - it passes checks that any correct reading must pass, whatever went wrong: every author is on the Bench, no
--     judge writes two opinions, a Bench of more than one has a majority (or the reporter says there is none), no
--     opinion is of unknown kind (packages/legal opinions.ts);
--   - and, for a Bench of more than one, the labeller reading the reporter's summary and the opening of every
--     paragraph on its own, without seeing the guess, finds the same opinions, authors and majority.
-- Otherwise it is 'pending' (not checked yet) or 'flagged' (a check failed or the readings differ; the problems are in
-- opinions_note) and every paragraph's opinion is 'unknown', so none of it can support "held" until resolved.

alter table sources
  add column bench text[],
  add column opinions_check text check (opinions_check in ('pending', 'confirmed', 'flagged')),
  add column opinions_note jsonb;
alter table chunks add column read_opinion opinion_type;

update chunks set read_opinion = opinion where opinion is not null;

-- Every judgment held so far is checked again; until then none of its paragraphs counts as the majority.
update sources set opinions_check = 'pending' where type = 'judgment';
update chunks c set opinion = 'unknown'
  from sources s
 where s.id = c.source_id and s.type = 'judgment' and c.opinion is not null and c.opinion <> 'unknown';

-- The editor's correction of a paragraph's opinion (review screen) is the reading from then on.
grant update (read_opinion) on chunks to nyaai_app;
