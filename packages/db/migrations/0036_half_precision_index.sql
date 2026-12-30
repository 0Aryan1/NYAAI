-- 0036: the meaning-search catalogue (HNSW) is built at half precision; the fingerprints stay at full precision
-- (decision 2026-12-30, docs/memory.md). A full-precision fingerprint (1024 numbers, just over 4 KB) fills an 8 KB index
-- page on its own, so the catalogue took about 8.2 KB a paragraph and must sit in memory for fast search: about 2.5-3.2
-- GB after the 2018-2026 load, more than the pilot server has. Built from `embedding::halfvec(1024)` it takes about a
-- third (317 MB -> 105 MB measured), and on 378 test questions the rounding never changed the true 50 nearest paragraphs
-- (catalogue recall vs the exact answer: 99.3% / 97.1% against 99.2% / 96.3% at full precision).
-- The column keeps the full numbers, so nothing has to be embedded again: the exact answer the test command
-- (`pnpm library vector-eval`) scores the catalogue against is computed from them, and a full-precision catalogue can be
-- rebuilt from them at any time if the half one ever falls short. Searches must order by the same expression,
-- `embedding::halfvec(1024) <=> $q::halfvec(1024)`, or the catalogue is not used.

set maintenance_work_mem = '512MB';

drop index if exists chunks_embedding_hnsw;
create index chunks_embedding_half_hnsw on chunks
  using hnsw ((embedding::halfvec(1024)) halfvec_cosine_ops) with (m = 16, ef_construction = 64);

reset maintenance_work_mem;
