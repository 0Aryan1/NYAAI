/**
 * The library editor confirms the leading cases of each topic (concept_links, kind leading_case; HLD D28, LIB-1).
 * A confirmed link makes the case must-cover in lectures on the topic; Explore shows it without the grey chip.
 * Every action here is undoable from the screen (confirm ↔ undo, remove ↔ put back). Runs as the editor (RLS).
 */
import type pg from 'pg';
import type { TopicCases } from '@nyaai/shared';
import { AppError } from '../../errors.ts';
import { keyColumns, keysetOf, keysetSql, type KeysetPage, type SortKey } from '../../lib/page.ts';

const notLinked = () => new AppError('NOT_FOUND', 'That case is not linked to this topic.');

const TOPIC_ORDER: SortKey[] = [
  { expr: 'lc.subject', dir: 'asc' },
  { expr: 'lc.name', dir: 'asc' },
  { expr: 'lc.id', dir: 'asc' },
];

/**
 * Topics with their leading cases, a page of topics at a time (by subject and name): those with a case still to
 * confirm, or all with a case. Each topic comes with all its cases (a handful), so a topic is never split.
 */
export async function listTopicCases(
  c: pg.PoolClient,
  show: 'unconfirmed' | 'all',
  page: KeysetPage,
): Promise<TopicCases> {
  const linked = `exists (select 1 from concept_links l join sources s on s.id = l.source_id
      where l.concept_id = lc.id and l.kind = 'leading_case' and s.status <> 'retired'
        and ($1 = 'all' or l.confirmed_at is null))`;
  const k = keysetSql(TOPIC_ORDER, page, 2);
  const concepts = (
    await c.query<{ id: string; name: string; subject: string }>(
      `select lc.id, lc.name, lc.subject${keyColumns(TOPIC_ORDER)} from legal_concepts lc
        where ${linked} and ${k.where}${k.tail}`,
      [show, ...k.params],
    )
  ).rows;
  const { rows: shown, nextCursor } = keysetOf(concepts, page, TOPIC_ORDER);
  const rows = (
    await c.query<{
      concept_id: string;
      source_id: string;
      title: string;
      court: string | null;
      decided_on: Date | null;
      confirmed_at: Date | null;
      confirmed_by: string | null;
    }>(
      `select l.concept_id, s.id as source_id, s.title, s.court, s.decided_on, l.confirmed_at, u.name as confirmed_by
         from concept_links l join sources s on s.id = l.source_id left join users u on u.id = l.confirmed_by
        where l.kind = 'leading_case' and s.status <> 'retired' and l.concept_id = any($2)
          and ($1 = 'all' or l.confirmed_at is null)
        order by s.decided_on nulls last, s.title`,
      [show, shown.map((x) => x.id)],
    )
  ).rows;
  const unconfirmed = (
    await c.query<{ n: number }>(
      "select count(*)::int n from concept_links l join sources s on s.id = l.source_id where l.kind = 'leading_case' and l.confirmed_at is null and s.status <> 'retired'",
    )
  ).rows[0]!.n;
  const topics = new Map<string, TopicCases['topics'][number]>(
    shown.map((x) => [x.id, { conceptId: x.id, name: x.name, subject: x.subject, cases: [] }]),
  );
  for (const x of rows)
    topics.get(x.concept_id)?.cases.push({
      sourceId: x.source_id,
      title: x.title,
      court: x.court,
      year: x.decided_on ? x.decided_on.getFullYear() : null,
      confirmedAt: x.confirmed_at?.toISOString() ?? null,
      confirmedBy: x.confirmed_by,
    });
  return { topics: [...topics.values()], nextCursor, counts: { unconfirmed } };
}

/** She confirms the case belongs to the topic (who and when are kept). */
export async function confirmLink(c: pg.PoolClient, conceptId: string, sourceId: string): Promise<void> {
  const r = await c.query(
    "update concept_links set confirmed_by = app_user(), confirmed_at = now() where concept_id = $1 and source_id = $2 and kind = 'leading_case'",
    [conceptId, sourceId],
  );
  if (!r.rowCount) throw notLinked();
}

export async function unconfirmLink(c: pg.PoolClient, conceptId: string, sourceId: string): Promise<void> {
  const r = await c.query(
    "update concept_links set confirmed_by = null, confirmed_at = null where concept_id = $1 and source_id = $2 and kind = 'leading_case'",
    [conceptId, sourceId],
  );
  if (!r.rowCount) throw notLinked();
}

/** "Not this topic": the link is removed (it can be put back). */
export async function removeLink(c: pg.PoolClient, conceptId: string, sourceId: string): Promise<void> {
  const r = await c.query(
    "delete from concept_links where concept_id = $1 and source_id = $2 and kind = 'leading_case'",
    [conceptId, sourceId],
  );
  if (!r.rowCount) throw notLinked();
}

/** A removed link put back (a click by mistake): as it was, unconfirmed. */
export async function restoreLink(c: pg.PoolClient, conceptId: string, sourceId: string): Promise<void> {
  const known = (
    await c.query(
      "select 1 from legal_concepts lc, sources s where lc.id = $1 and s.id = $2 and s.type = 'judgment' and s.status <> 'retired'",
      [conceptId, sourceId],
    )
  ).rowCount;
  if (!known) throw new AppError('NOT_FOUND', 'We could not find that topic or case.');
  await c.query(
    "insert into concept_links (concept_id, source_id, kind) values ($1, $2, 'leading_case') on conflict do nothing",
    [conceptId, sourceId],
  );
}
