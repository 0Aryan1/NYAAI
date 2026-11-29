/**
 * Topic coverage and editing for the library editor (LIB-1; LLD `/library/concepts`, ConceptEditor). A topic is
 * taught from its key sections (the Act's words) and its leading cases; search adds both to every question that
 * names the topic, and a confirmed leading case is must-cover in lectures (services/search). Here she sees every topic
 * with what it has, adds and renames topics, and links sections and cases she chose (her links count as confirmed).
 * Removed sources never count. Runs as the editor (RLS: concepts_editor, lib_editor).
 */
import type pg from 'pg';
import type { AddKeySection, SaveConcept, TopicCoverage, TopicCoverageItem } from '@nyaai/shared';
import { AppError } from '../../errors.ts';
import { keyColumns, keysetOf, keysetSql, type KeysetPage, type SortKey } from '../../lib/page.ts';
import { confirmLink, restoreLink } from './review.ts';

/**
 * Every topic with its link counts and its rating rank (0 empty, 1 partial, 2 covered): the SQL twin of `topicRating`
 * in @nyaai/shared (a test checks they agree). Removed sources never count. Used by the coverage list and the home.
 */
export const TOPICS_RATED = `
  select lc.id, lc.name, lc.subject, lc.aliases,
         case when t.sections = 0 and t.cases = 0 then 0 when t.sections > 0 and t.confirmed > 0 then 2 else 1 end as rank
    from legal_concepts lc
    cross join lateral (
      select count(*) filter (where l.kind = 'key_section')::int as sections,
             count(*) filter (where l.kind = 'leading_case')::int as cases,
             count(*) filter (where l.kind = 'leading_case' and l.confirmed_at is not null)::int as confirmed
        from concept_links l join sources s on s.id = l.source_id
       where l.concept_id = lc.id and s.status <> 'retired') t
   where lc.college_id = global_college() or lc.college_id = app_college()`;

const COVERAGE_ORDER: SortKey[] = [
  { expr: 'rank', dir: 'asc' },
  { expr: 'subject', dir: 'asc' },
  { expr: 'name', dir: 'asc' },
  { expr: 'id', dir: 'asc' },
];

/**
 * Topics weakest first (empty, partial, covered; then subject and name), a page at a time, each with its key sections
 * and leading cases; for one subject and words in the name or other names. The ratings' totals and every subject's
 * size come with every page.
 */
export async function topicCoverage(
  c: pg.PoolClient,
  query: { subject?: string | undefined; q?: string | undefined; id?: string | undefined },
  page: KeysetPage,
): Promise<TopicCoverage> {
  const words = query.q || null;
  const subject = query.subject || null;
  const matches = `($1::text is null or name ilike '%' || $1 || '%'
      or exists (select 1 from unnest(aliases) a where a ilike '%' || $1 || '%'))`;
  const k = keysetSql(COVERAGE_ORDER, page, 4);
  const concepts = (
    await c.query<{ id: string; name: string; subject: string; aliases: string[] }>(
      `select id, name, subject, aliases${keyColumns(COVERAGE_ORDER)} from (${TOPICS_RATED}) r
        where ${matches} and ($2::text is null or subject = $2) and ($3::uuid is null or id = $3)
          and ${k.where}${k.tail}`,
      [words, subject, query.id ?? null, ...k.params],
    )
  ).rows;
  const { rows: shown, nextCursor } = keysetOf(concepts, page, COVERAGE_ORDER);
  const ids = shown.map((x) => x.id);
  const totals = (
    await c.query<{ empty: number; partial: number; covered: number }>(
      `select count(*) filter (where rank = 0)::int as empty, count(*) filter (where rank = 1)::int as partial,
              count(*) filter (where rank = 2)::int as covered
         from (${TOPICS_RATED}) r where ${matches} and ($2::text is null or subject = $2)`,
      [words, subject],
    )
  ).rows[0]!;
  const subjects = (
    await c.query<{ subject: string; topics: number }>(
      `select subject, count(*)::int as topics from (${TOPICS_RATED}) r where ${matches} group by subject order by subject`,
      [words],
    )
  ).rows;
  const sections = (
    await c.query<{
      concept_id: string;
      chunk_id: string | null;
      source_id: string;
      law_text: string;
      number: string | null;
      header: string | null;
    }>(
      `select l.concept_id, l.chunk_id, l.source_id, coalesce(s.act_name, s.title) as law_text,
              coalesce(k.section, k.article) as number, k.header
         from concept_links l join sources s on s.id = l.source_id
         left join chunks k on k.id = l.chunk_id
        where l.kind = 'key_section' and s.status <> 'retired' and l.concept_id = any($1)
        order by coalesce(s.act_name, s.title), k.seq nulls first`,
      [ids],
    )
  ).rows;
  const cases = (
    await c.query<{
      concept_id: string;
      source_id: string;
      title: string;
      court: string | null;
      decided_on: Date | null;
      confirmed: boolean;
    }>(
      `select l.concept_id, s.id as source_id, s.title, s.court, s.decided_on, l.confirmed_at is not null as confirmed
         from concept_links l join sources s on s.id = l.source_id
        where l.kind = 'leading_case' and s.status <> 'retired' and l.concept_id = any($1)
        order by s.decided_on nulls last, s.title`,
      [ids],
    )
  ).rows;
  const byId = new Map<string, TopicCoverageItem>(
    shown.map((x) => [
      x.id,
      { conceptId: x.id, name: x.name, subject: x.subject, aliases: x.aliases, keySections: [], leadingCases: [] },
    ]),
  );
  for (const s of sections)
    byId.get(s.concept_id)?.keySections.push({
      chunkId: s.chunk_id,
      sourceId: s.source_id,
      lawText: s.law_text,
      number: s.number,
      // The header is "Act › Chapter › s. 52 Transfer of property pending suit": the last part names the section.
      title: s.header?.split(' › ').at(-1) ?? 'The whole text',
    });
  for (const x of cases)
    byId.get(x.concept_id)?.leadingCases.push({
      sourceId: x.source_id,
      title: x.title,
      court: x.court,
      year: x.decided_on ? x.decided_on.getFullYear() : null,
      confirmed: x.confirmed,
    });
  return { topics: [...byId.values()], nextCursor, counts: totals, subjects };
}

const clean = (aliases: string[]) => [...new Set(aliases.map((a) => a.trim()).filter((a) => a.length >= 2))];

/** A topic with this name already exists in this subject (names are compared ignoring case). */
async function assertNewName(c: pg.PoolClient, body: SaveConcept, except: string | null): Promise<void> {
  const taken = await c.query(
    `select 1 from legal_concepts
      where lower(name) = lower($1) and lower(subject) = lower($2) and ($3::uuid is null or id <> $3)
        and (college_id = global_college() or college_id = app_college())`,
    [body.name, body.subject, except],
  );
  if (taken.rowCount)
    throw new AppError('VALIDATION_FAILED', `There is already a topic called “${body.name}” in ${body.subject}.`);
}

/** A new topic of the shared library; she is recorded as the one who curated it. */
export async function createConcept(c: pg.PoolClient, body: SaveConcept): Promise<string> {
  await assertNewName(c, body, null);
  return (
    await c.query<{ id: string }>(
      `insert into legal_concepts (college_id, name, subject, aliases, curated_by)
       values (global_college(), $1, $2, $3, app_user()) returning id`,
      [body.name, body.subject, clean(body.aliases)],
    )
  ).rows[0]!.id;
}

/** Rename a topic, move it to another subject, or change its other names. */
export async function updateConcept(c: pg.PoolClient, id: string, body: SaveConcept): Promise<void> {
  await assertNewName(c, body, id);
  const r = await c.query(
    `update legal_concepts set name = $2, subject = $3, aliases = $4, curated_by = app_user(), updated_at = now()
      where id = $1 and (college_id = global_college() or college_id = app_college())`,
    [id, body.name, body.subject, clean(body.aliases)],
  );
  if (!r.rowCount) throw new AppError('NOT_FOUND', 'We could not find that topic.');
}

/**
 * A section (or Article) of a law text in the library becomes a key section of the topic: search then adds it to every
 * question naming the topic, and lectures check its provisos and explanations are covered.
 */
export async function addKeySection(c: pg.PoolClient, conceptId: string, body: AddKeySection): Promise<void> {
  const concept = await c.query('select 1 from legal_concepts where id = $1', [conceptId]);
  if (!concept.rowCount) throw new AppError('NOT_FOUND', 'We could not find that topic.');
  const chunk = (
    await c.query<{ id: string }>(
      `select k.id from chunks k join sources s on s.id = k.source_id
        where k.source_id = $1 and k.parent_id is null and s.type in ('act', 'constitution') and s.status <> 'retired'
          and upper(coalesce(k.section, k.article)) = upper($2)
        order by k.seq limit 1`,
      [body.sourceId, body.section.replace(/^(s|section|art|article)\.?\s*/i, '')],
    )
  ).rows[0];
  if (!chunk) throw new AppError('NOT_FOUND', `Section ${body.section} is not in the library's copy of that law text.`);
  await c.query(
    `insert into concept_links (concept_id, source_id, chunk_id, kind, confirmed_by, confirmed_at)
     values ($1, $2, $3, 'key_section', app_user(), now()) on conflict do nothing`,
    [conceptId, body.sourceId, chunk.id],
  );
}

/** A key section that does not belong to the topic is unlinked (the section itself stays in the library). */
export async function removeKeySection(c: pg.PoolClient, conceptId: string, chunkId: string): Promise<void> {
  const r = await c.query(
    "delete from concept_links where concept_id = $1 and chunk_id = $2 and kind = 'key_section'",
    [conceptId, chunkId],
  );
  if (!r.rowCount) throw new AppError('NOT_FOUND', 'That section is not linked to this topic.');
}

/** A judgment she chose becomes a leading case of the topic, confirmed (she is the one who decided). */
export async function addLeadingCase(c: pg.PoolClient, conceptId: string, sourceId: string): Promise<void> {
  await restoreLink(c, conceptId, sourceId);
  await confirmLink(c, conceptId, sourceId);
}
