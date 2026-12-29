-- 0028: permissions granted to CNLU (owner, 2026-12-29; docs/memory.md).
--
-- The owner obtained permission, on behalf of CNLU, from the Law Commission of India, CLPR (its copy of the
-- Constituent Assembly Debates), IBBI and the journals, on one condition: their exact credit wording is shown. The
-- letters and the wording are still to be attached. Until a place's wording is recorded its material stays
-- testing-only ("permission pending"), because the condition cannot be met yet; `pnpm library terms --grant <key>
-- --credit "<exact words>" --ref "<letter, date>"` then records it and the material is shown with that credit.

-- CLPR's copy of the Debates (constitutionofindia.net) is published material: origin 'publisher', mirror 'clpr'.
insert into library_terms (key, licence, credit, use_scope, may_store, may_adapt, licence_evidence, checked_on)
values ('clpr', 'permission-needed', 'Centre for Law and Policy Research (CLPR), constitutionofindia.net', 'testing_only',
        true, true, '"All Rights Reserved"; contact cadindia@clpr.org.in (docs/library-sources.md)', '2026-12-28');

create or replace function library_via(url text) returns text language sql immutable as $$
  select case
    when url like 'https://indian-supreme-court-judgments.s3.%' then 'aws:indian-supreme-court-judgments'
    when url like 'https://indian-high-court-judgments.s3.%' then 'aws:indian-high-court-judgments'
    when url ~ '^https?://(www\.)?constitutionofindia\.net/' then 'clpr'
  end
$$;

update library_terms
   set licence = 'permission-granted-credit-pending',
       permission_ref = 'Permission granted to CNLU (owner, recorded 2026-12-29). Condition: the publisher''s exact '
                        || 'credit wording is shown. The letter and the wording are to be attached.',
       licence_evidence = 'Permission granted to CNLU; the letter is to be attached',
       checked_on = date '2026-12-29',
       updated_at = now()
 where key in ('law_commission', 'clpr', 'ibbi', 'publisher');
