/**
 * Library editor review of law texts: Acts and the Constitution (LIB-1 "new and live-lookup sources").
 *  - list: every shared Act and the Constitution, with the sections held and the section numbers missing between 1
 *    and the last (worked out from the sections held, so a reading fault such as Hindu Succession's lost ss. 7–14 shows
 *    at once, and stays current after a reload);
 *  - approve: a text a gap lookup loaded by itself is the right Act and edition: provisional → live;
 *  - checked: an official text that went live on loading has been sampled (its review item closes; nothing else);
 *  - removing and putting back are the generic `retireSource` / `restoreSource` (services/review/index.ts).
 * Runs as the editor (RLS).
 */
import type pg from 'pg';
import { missingSections } from '@nyaai/legal';
import type { LawText, LawTextItem, LawTextList } from '@nyaai/shared';
import { AppError } from '../../errors.ts';
import { approveSource, resolveQueueItem } from './index.ts';

const LAW_TYPES = ['act', 'constitution'];

interface Row {
  id: string;
  type: 'act' | 'constitution';
  title: string;
  act_name: string | null;
  act_year: number | null;
  origin: string;
  status: LawTextItem['status'];
  url: string | null;
  fetched_at: Date | null;
  numbers: string[] | null;
  open_review: boolean;
  by_lookup: boolean;
  removed_reason: string | null;
}

const COLUMNS = `s.id, s.type, s.title, s.act_name, s.act_year, s.origin, s.status, s.url, s.fetched_at,
  (select array_agg(coalesce(k.section, k.article)) from chunks k where k.source_id = s.id and k.parent_id is null
     and coalesce(k.section, k.article) is not null) as numbers,
  exists (select 1 from review_queue q where q.ref_id = s.id and q.kind = 'provisional_source'
            and q.state in ('open', 'in_progress')) as open_review,
  exists (select 1 from library_gaps g where s.id = any(g.loaded_source_ids)) as by_lookup,
  (select q.resolution->>'reason' from review_queue q where q.ref_id = s.id and q.resolution->>'action' = 'removed'
     order by q.resolved_at desc limit 1) as removed_reason`;

function toItem(r: Row): LawTextItem {
  const numbers = [...new Set(r.numbers ?? [])];
  return {
    id: r.id,
    type: r.type,
    title: r.title,
    actName: r.act_name,
    actYear: r.act_year,
    origin: r.origin,
    status: r.status,
    sections: numbers.length,
    missingSections: r.type === 'act' ? missingSections(numbers.map((n) => ({ number: n, parentKey: null }))) : [],
    checked: r.status === 'live' && !r.open_review,
    loadedByLookup: r.by_lookup,
    fetchedAt: r.fetched_at?.toISOString() ?? null,
    note: r.status === 'retired' ? r.removed_reason : null,
  };
}

/** Every shared law text, by title: Acts first by name, then the Constitution. Removed ones included (their tab). */
export async function listLawTexts(c: pg.PoolClient): Promise<LawTextList> {
  const rows = (
    await c.query<Row>(
      `select ${COLUMNS} from sources s
        where s.type::text = any($1) and s.visibility = 'shared' and s.content_hash not like 'pending:%'
        order by s.type, s.title, s.id`,
      [LAW_TYPES],
    )
  ).rows;
  return { lawTexts: rows.map(toItem) };
}

/** One law text with its sections (or Articles) in order: what she reads to check it. */
export async function getLawText(c: pg.PoolClient, id: string): Promise<LawText | null> {
  const row = (
    await c.query<Row>(`select ${COLUMNS} from sources s where s.id = $1 and s.type::text = any($2)`, [id, LAW_TYPES])
  ).rows[0];
  if (!row) return null;
  const sections = (
    await c.query<{
      id: string;
      number: string | null;
      header: string | null;
      chapter: string | null;
      law_status: string | null;
      text: string;
    }>(
      `select id, coalesce(section, article) as number, header, chapter, law_status, text
         from chunks where source_id = $1 and parent_id is null order by seq`,
      [id],
    )
  ).rows;
  return {
    ...toItem(row),
    url: row.url,
    sectionList: sections.map((s) => ({
      chunkId: s.id,
      number: s.number,
      // The header is "Act › Chapter › s. 56 Agreement to do impossible act": the last part names the section.
      title: s.header?.split(' › ').at(-1) ?? s.number ?? '',
      chapter: s.chapter,
      repealed: s.law_status === 'repealed',
      text: s.text,
    })),
  };
}

/** A text a gap lookup loaded is the right Act and edition, and reads whole: provisional → live. */
export async function approveLawText(c: pg.PoolClient, id: string): Promise<void> {
  await approveSource(c, id, LAW_TYPES, 'That law text is not waiting for approval.');
}

/** She has sampled an official text that went live when it was loaded: its review item is closed. */
export async function markLawTextChecked(c: pg.PoolClient, id: string): Promise<void> {
  const s = await c.query(
    "select 1 from sources where id = $1 and type::text = any($2) and status = 'live' and visibility = 'shared'",
    [id, LAW_TYPES],
  );
  if (!s.rowCount) throw new AppError('NOT_FOUND', 'That law text is not live in the library.');
  await resolveQueueItem(c, id, 'provisional_source', { action: 'sampled' });
}

/** A law text that can be split again from its stored original (it was loaded, and not removed). */
export async function assertReloadable(c: pg.PoolClient, id: string): Promise<void> {
  const s = (
    await c.query<{ status: string; storage_key: string | null }>(
      'select status, storage_key from sources where id = $1 and type::text = any($2)',
      [id, LAW_TYPES],
    )
  ).rows[0];
  if (!s) throw new AppError('NOT_FOUND', 'We could not find that law text.');
  if (s.status === 'retired') throw new AppError('VALIDATION_FAILED', 'Put it back first, then load it again.');
  if (!s.storage_key)
    throw new AppError('VALIDATION_FAILED', 'Its original file is not stored, so it cannot be read again.');
}
