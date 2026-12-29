-- 0027: source credit and licence on every document (library plan step 8; docs/library-format.md section 5;
-- decision 2026-12-29 in docs/memory.md).
--
-- One table says, for each place documents come from (an origin, or a mirror such as the AWS copy of eSCR), the
-- licence, the exact credit to show, who may see it (use_scope), whether we may keep the file and adapt the text, and
-- where the terms were read. Every work and copy takes its terms from it (a mirror's row first, else the origin's),
-- filled by trigger, so no writer changes. When the terms change (the Law Commission grants permission), one update
-- of the row updates every work and copy from that place, except those with a permission of their own.
--
-- Teachers see any, non_commercial and testing_only ("permission pending"); blocked is never shown (owner,
-- 2026-12-29). "terms-not-verified" means nobody has yet read the place's terms; it is the owner's list to check.

create table library_terms (
  key text primary key,                 -- an origin ('law_commission') or a mirror ('aws:indian-supreme-court-judgments')
  licence text not null,
  credit text,                          -- the exact words to show; null when there is none to give
  use_scope use_scope not null,
  may_store boolean not null default true,
  may_adapt boolean not null default true,
  licence_evidence text not null,       -- where and how the terms were read, or why they were not
  checked_on date,
  permission_ref text,                  -- the email or letter granting permission, and its date
  updated_at timestamptz not null default now()
);

insert into library_terms (key, licence, credit, use_scope, may_store, may_adapt, licence_evidence, checked_on) values
  ('aws:indian-supreme-court-judgments', 'cc-by-4.0',
   'Supreme Court of India, Supreme Court Reports (eSCR); copy from the Indian Supreme Court Judgments dataset on AWS Open Data, CC BY 4.0',
   'any', true, true, 'The dataset''s licence on AWS Open Data and eSCR''s reuse terms (docs/library-sources.md)', '2026-12-28'),
  ('aws:indian-high-court-judgments', 'cc-by-4.0',
   'High Courts of India, through eCourts; copy from the Indian High Court Judgments dataset on AWS Open Data, CC BY 4.0',
   'any', true, true, 'The dataset''s licence on AWS Open Data (docs/library-sources.md)', '2026-12-28'),
  ('escr', 'gov-reuse-with-credit', 'Supreme Court of India, Supreme Court Reports (eSCR)',
   'any', true, true, 'eSCR: reuse with prominent credit (docs/library-sources.md)', '2026-12-28'),
  ('court_site', 'terms-not-verified', 'Supreme Court of India',
   'any', true, true, 'A court website other than eSCR: terms not read', null),
  ('ecourts', 'terms-not-verified', 'High Courts of India, through eCourts',
   'any', true, true, 'eCourts directly: terms not read (only the AWS copy''s licence was)', null),
  ('nclt', 'gov-reuse-with-credit', 'National Company Law Tribunal',
   'any', true, true, 'NCLT copyright policy: may be reproduced free of charge, source prominently acknowledged (docs/library-sources.md)', '2026-12-28'),
  ('nclat', 'gov-reuse-with-credit', 'National Company Law Appellate Tribunal',
   'any', true, true, 'NCLAT: same reproduction terms as NCLT (docs/library-sources.md)', '2026-12-28'),
  ('india_code', 'terms-not-verified', 'India Code, Legislative Department, Ministry of Law and Justice, Government of India',
   'any', true, true, 'Not read: the site is built by script (docs/library-sources.md)', null),
  ('legislative_dept', 'terms-not-verified', 'Legislative Department, Ministry of Law and Justice, Government of India',
   'any', true, true, 'Not read', null),
  ('egazette', 'terms-not-verified', 'The Gazette of India',
   'any', true, true, 'Not read: certificate error (docs/library-sources.md)', null),
  ('mca', 'terms-not-verified', 'Ministry of Corporate Affairs, Government of India',
   'any', true, true, 'Not read: the site refused (docs/library-sources.md)', null),
  ('sebi', 'terms-not-verified', 'Securities and Exchange Board of India',
   'any', true, true, 'Not read', null),
  ('ibbi', 'terms-not-verified', 'Insolvency and Bankruptcy Board of India',
   'testing_only', true, true, 'Not read: an "All Rights Reserved" footer; the website policy not read (docs/library-sources.md)', null),
  ('lok_sabha', 'terms-not-verified', 'Lok Sabha Secretariat',
   'testing_only', true, true, 'The Lok Sabha copy of the Constituent Assembly Debates could not be reached (docs/library-sources.md)', null),
  ('law_commission', 'permission-needed', 'Law Commission of India',
   'testing_only', true, true, '"May be reproduced free of charge after taking proper permission by sending a mail to us", source prominently acknowledged (docs/library-sources.md)', '2026-12-28'),
  ('publisher', 'permission-needed', null,
   'testing_only', true, true, 'Each journal''s licence is read or permission asked, per work (docs/library-sources.md)', null),
  ('indian_kanoon', 'api-terms', 'Indian Kanoon (indiankanoon.org)',
   'any', true, true, 'Paid API; texts are kept provisional with an expiry (docs/library-sources.md)', null),
  ('perplexity', 'web', null, 'any', false, true, 'Web search results: never evidence for a statement of law', null),
  ('admin', 'editor-upload', 'Uploaded by the library team',
   'any', true, true, 'The library editor''s responsibility', null),
  ('upload', 'own-material', null, 'any', true, true, 'A teacher''s own file', null);

alter table library_terms enable row level security;
alter table library_terms force row level security;
grant select on library_terms to nyaai_app, nyaai_worker;
create policy terms_read on library_terms for select to nyaai_app, nyaai_worker using (app_user() is not null);
create policy terms_library on library_terms for all to nyaai_library using (true) with check (true);
create policy owner_all on library_terms to nyaai_owner using (true) with check (true);

-- The work's own terms (its copy in use), as on source_copies.
alter table sources
  add column via text,
  add column licence text,
  add column credit text,
  add column permission_ref text;

-- The mirror a file came through, from its link (writers need not say).
create function library_via(url text) returns text language sql immutable as $$
  select case
    when url like 'https://indian-supreme-court-judgments.s3.%' then 'aws:indian-supreme-court-judgments'
    when url like 'https://indian-high-court-judgments.s3.%' then 'aws:indian-high-court-judgments'
  end
$$;

-- What a work or copy is allowed: the mirror's terms, else the origin's; scope 'any' when neither is listed.
create or replace function library_use_scope(o source_origin) returns use_scope
language sql stable as $$
  select coalesce((select use_scope from library_terms where key = o::text), 'any'::use_scope)
$$;

create function library_fill_terms(o source_origin, v text, out licence text, out credit text, out use_scope use_scope,
                                   out may_store boolean, out may_adapt boolean, out evidence text, out checked date)
language sql stable as $$
  select t.licence, t.credit, t.use_scope, t.may_store, t.may_adapt, t.licence_evidence, t.checked_on
    from library_terms t where t.key = v or t.key = o::text
   order by (t.key = v) is true desc
   limit 1
$$;

-- Works: the 0025 trigger, now also filling via and the terms. An explicit value wins; a work with a permission of
-- its own (permission_ref) keeps its terms when its origin's change.
create or replace function sources_fill_format() returns trigger language plpgsql as $$
declare t record;
begin
  if tg_op = 'INSERT' then
    new.via := coalesce(new.via, library_via(new.url));
    select * into t from library_fill_terms(new.origin, new.via);
    new.authority   := coalesce(new.authority, library_authority(new.type, new.court_level, new.jurisdiction));
    new.use_scope   := coalesce(new.use_scope, t.use_scope, 'any');
    new.licence     := coalesce(new.licence, t.licence);
    new.credit      := coalesce(new.credit, t.credit);
    new.text_origin := coalesce(new.text_origin, library_text_origin(new.origin, new.scanned));
  else
    if new.via is not distinct from old.via and new.url is distinct from old.url then
      new.via := library_via(new.url);
    end if;
    if new.authority is not distinct from old.authority
       and (new.type, new.court_level, new.jurisdiction) is distinct from (old.type, old.court_level, old.jurisdiction) then
      new.authority := library_authority(new.type, new.court_level, new.jurisdiction);
    end if;
    if new.text_origin is not distinct from old.text_origin
       and (new.origin, new.scanned) is distinct from (old.origin, old.scanned) then
      new.text_origin := library_text_origin(new.origin, new.scanned);
    end if;
    -- An official copy took over (origin or mirror changed): its terms come with it.
    if (new.origin, new.via) is distinct from (old.origin, old.via) and new.permission_ref is null then
      select * into t from library_fill_terms(new.origin, new.via);
      if new.use_scope is not distinct from old.use_scope then new.use_scope := coalesce(t.use_scope, 'any'); end if;
      if new.licence is not distinct from old.licence then new.licence := t.licence; end if;
      if new.credit is not distinct from old.credit then new.credit := t.credit; end if;
    end if;
  end if;
  if new.type = 'judgment' and new.decided_on is not null
     and (tg_op = 'INSERT' or new.decided_on is distinct from old.decided_on or new.dated_on is null) then
    new.dated_on := new.decided_on;
    new.date_kind := 'decided';
  end if;
  return new;
end $$;

create or replace function source_copies_fill_format() returns trigger language plpgsql as $$
declare t record;
begin
  if tg_op = 'INSERT' then
    new.via := coalesce(new.via, library_via(new.url));
    select * into t from library_fill_terms(new.origin, new.via);
    new.text_origin := coalesce(new.text_origin, library_text_origin(new.origin, new.scanned));
    new.licence := coalesce(new.licence, t.licence);
    new.credit := coalesce(new.credit, t.credit);
    new.use_scope := coalesce(new.use_scope, t.use_scope);
    new.licence_evidence := coalesce(new.licence_evidence, t.evidence);
    new.licence_checked_at := coalesce(new.licence_checked_at, t.checked);
    if t.licence is not null then
      new.may_store := t.may_store;
      new.may_adapt := t.may_adapt;
    end if;
  elsif new.text_origin is not distinct from old.text_origin
        and (new.origin, new.scanned) is distinct from (old.origin, old.scanned) then
    new.text_origin := library_text_origin(new.origin, new.scanned);
  end if;
  return new;
end $$;

-- New terms for a place reach every work and copy from it, except those with a permission of their own.
create function library_terms_apply() returns trigger language plpgsql as $$
begin
  update sources s set licence = new.licence, credit = new.credit, use_scope = new.use_scope
   where coalesce(s.via, s.origin::text) = new.key and s.permission_ref is null;
  update source_copies c set licence = new.licence, credit = new.credit, use_scope = new.use_scope,
         may_store = new.may_store, may_adapt = new.may_adapt, licence_evidence = new.licence_evidence,
         licence_checked_at = new.checked_on, permission_ref = new.permission_ref
   where coalesce(c.via, c.origin::text) = new.key;
  return null;
end $$;
create trigger library_terms_apply after update on library_terms
  for each row execute function library_terms_apply();

-- Today's library: mirrors from links, then terms.
update sources set via = library_via(url) where via is null and library_via(url) is not null;
update source_copies set via = library_via(url) where via is null and library_via(url) is not null;
update sources s set (licence, credit, use_scope) =
  (select t.licence, t.credit, coalesce(t.use_scope, s.use_scope) from library_fill_terms(s.origin, s.via) t)
 where s.licence is null;
update source_copies c set (licence, credit, use_scope, may_store, may_adapt, licence_evidence, licence_checked_at) =
  (select t.licence, t.credit, coalesce(t.use_scope, 'any'), coalesce(t.may_store, c.may_store),
          coalesce(t.may_adapt, c.may_adapt), t.evidence, t.checked
     from library_fill_terms(c.origin, c.via) t)
 where c.licence is null;
