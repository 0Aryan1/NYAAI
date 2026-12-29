-- 0029: two new kinds of line (library plan step 9; docs/library-format.md, "Authority").
--   history  what a body recommended or said ("The Law Commission recommended…", "In the Constituent Assembly, …")
--   opinion  what a writer argues ("Baxi argues…")
-- Debates and Law Commission or committee reports support only history lines and quotations; papers only opinion
-- lines. Check C6 enforces it (packages/checker-rules).
alter table citations drop constraint citations_claim_type_check;
alter table citations add constraint citations_claim_type_check check (claim_type in
  ('rule', 'holding', 'date', 'punishment', 'time_limit', 'mapping', 'quote', 'fact', 'example', 'news_report',
   'history', 'opinion'));
