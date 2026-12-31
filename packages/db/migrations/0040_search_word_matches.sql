-- Word search through its index, for the app's roles (2026-12-31).
--
-- On a table under row-level security, Postgres uses an index for a condition only when the condition's function is
-- marked leakproof; the text-search match (`@@`) is not, so every word search as nyaai_app read all of chunks (2–11 s
-- at 260,000 paragraphs; under a second when the library was 40,000). This function finds the matching paragraphs
-- with the owner's rights, through chunks_tsv_gin, and returns only their ids and rank, for:
--  - shared rows of the reader's college or the shared library, and
--  - the reader's own private rows of the sources she named (`notes`),
-- which is chunks_read (0001), narrowed. The caller reads the rows themselves as nyaai_app, under chunks_read as ever:
-- a row this function wrongly returned would still not be shown (two locks). Only ids and ranks leave it.
create function search_word_matches(q tsquery, notes uuid[], lim integer)
returns table (id uuid, rank real)
language sql stable security definer set search_path = public, pg_temp as $$
  select c.id, ts_rank_cd(c.tsv, q) as rank
    from chunks c
   where c.tsv @@ q
     and ((c.visibility = 'shared' and (c.college_id = app_college() or c.college_id = global_college()))
          or (c.visibility = 'private' and c.owner_id = app_user() and c.source_id = any(notes)))
   order by rank desc
   limit lim
$$;
revoke all on function search_word_matches(tsquery, uuid[], integer) from public;
grant execute on function search_word_matches(tsquery, uuid[], integer) to nyaai_app, nyaai_worker;
