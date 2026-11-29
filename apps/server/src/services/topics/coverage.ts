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
import { confirmLink, restoreLink } from './review.ts';

/** Every topic of the shared library (and the editor's college), with its key sections and leading cases. */
export async function topicCoverage(c: pg.PoolClient): Promise<TopicCoverage> {
  const concepts = (
    await c.query<{ id: string; name: string; subject: string; aliases: string[] }>(
      `select id, name, subject, aliases from legal_concepts
        where college_id = global_college() or college_id = app_college()
        order by subject, name`,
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
        where l.kind = 'key_section' and s.status <> 'retired'
        order by coalesce(s.act_name, s.title), k.seq nulls first`,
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
        where l.kind = 'leading_case' and s.status <> 'retired'
        order by s.decided_on nulls last, s.title`,
    )
  ).rows;
  const byId = new Map<string, TopicCoverageItem>(
    concepts.map((x) => [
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
  return { topics: [...byId.values()] };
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
