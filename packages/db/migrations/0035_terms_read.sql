-- 0035: the terms of India Code and the Legislative Department, read by the owner on 2026-12-30 (decision in
-- docs/memory.md). India Code is the Legislative Department's site (Ministry of Law and Justice): its own terms give
-- the material "as is", without warranty of any kind (so its accuracy is ours to check, as the loader already does
-- with missing sections), and the Department's policy lets it be "reproduced free of charge in any format or media
-- without requiring specific permission". Both become reuse with credit, the credit already shown on every work.
-- Indian Kanoon is used through its paid API; nothing about storing its texts was read, so its texts stay provisional
-- with an expiry, as before.

update library_terms
   set licence = 'gov-reuse-with-credit',
       licence_evidence = 'Legislative Department''s policy: "may be reproduced free of charge in any format or media without requiring specific permission"; India Code''s terms: material provided "as is", without warranty (read by the owner, 2026-12-30)',
       checked_on = '2026-12-30', updated_at = now()
 where key in ('india_code', 'legislative_dept');

update library_terms
   set licence_evidence = 'Used through Indian Kanoon''s paid API (owner, 2026-12-30); its terms on keeping texts not read, so texts are kept provisional with an expiry (docs/library-sources.md)',
       updated_at = now()
 where key = 'indian_kanoon';
