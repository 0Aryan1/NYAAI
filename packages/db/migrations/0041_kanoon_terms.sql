-- 0041: Indian Kanoon's API terms, read by the owner on 2027-01-01 (decision in docs/memory.md).
--
-- What the terms say (https://api.indiankanoon.org/terms/ and /pricing/, read 2027-01-01):
--  - nothing limits keeping what the API returns: no storage or caching clause, no time limit;
--  - every use that shows Kanoon's documents to users, directly or as the context of an AI answer, must carry the
--    "powered by IKanoon" logo, "full and clearly visible, never altered, resized or partially covered": on top of the
--    results when shown directly, in a prominent place such as an About page when used for AI answers;
--  - "Non-commercial use case will get free Rs. 10,000 every month" after the administrator checks the use case.
-- NYAAI is a non-commercial application (owner, 2027-01-01), so Kanoon's texts become non-commercial use, kept.
--
-- Two new facts per place, so the next change of terms is one row update, not code:
--  - keep_days: how long its texts may be kept; null = permanently. A work's expires_at follows it (the Kanoon
--    loader reads it; a later change of the row re-dates every work already held).
--  - credit_logo: the logo its terms require beside the credit, by name ('ikanoon'); the web app holds the image,
--    unaltered, under that name. Read with the work, through library_credit_logo (mirror first, then origin).

alter table library_terms
  add column keep_days integer check (keep_days > 0),
  add column credit_logo text;

-- The logo a work's credit must show: its mirror's terms first, else its origin's (as library_fill_terms). A work
-- with a permission of its own shows its own credit only.
create function library_credit_logo(o source_origin, v text, permission text) returns text
language sql stable as $$
  select case when permission is null then
    (select t.credit_logo from library_terms t where t.key = v or t.key = o::text
      order by (t.key = v) is true desc limit 1)
  end
$$;

-- New terms for a place reach every work and copy from it (0027), and now also re-date its works' expiry when how
-- long they may be kept changes.
create or replace function library_terms_apply() returns trigger language plpgsql as $$
begin
  update sources s set licence = new.licence, credit = new.credit, use_scope = new.use_scope
   where coalesce(s.via, s.origin::text) = new.key and s.permission_ref is null;
  update source_copies c set licence = new.licence, credit = new.credit, use_scope = new.use_scope,
         may_store = new.may_store, may_adapt = new.may_adapt, licence_evidence = new.licence_evidence,
         licence_checked_at = new.checked_on, permission_ref = new.permission_ref
   where coalesce(c.via, c.origin::text) = new.key;
  if new.keep_days is distinct from old.keep_days then
    update sources s
       set expires_at = case when new.keep_days is null then null
                             else coalesce(s.fetched_at, now()) + make_interval(days => new.keep_days) end
     where coalesce(s.via, s.origin::text) = new.key and s.permission_ref is null;
  end if;
  return null;
end $$;

-- Today's terms. Until now Kanoon texts were kept for 30 days (KANOON_CACHE_DAYS), the safe default while the
-- terms were unread: that is the row's keep_days until this update, so the trigger sees the change to "permanently".
update library_terms set keep_days = 30 where key = 'indian_kanoon';
update library_terms
   set licence = 'api-terms-non-commercial',
       credit = 'powered by IKanoon (Indian Kanoon, indiankanoon.org)',
       credit_logo = 'ikanoon',
       use_scope = 'non_commercial',
       may_store = true,
       may_adapt = true,
       keep_days = null,
       licence_evidence = 'Indian Kanoon API terms (api.indiankanoon.org/terms/) set no limit on keeping documents and require the "powered by IKanoon" logo, unaltered, on top of results shown directly and in a prominent place (such as About) for AI answers; pricing page: "Non-commercial use case will get free Rs. 10,000 every month" after use-case verification. NYAAI is non-commercial (owner, 2027-01-01)',
       checked_on = '2027-01-01',
       updated_at = now()
 where key = 'indian_kanoon';
