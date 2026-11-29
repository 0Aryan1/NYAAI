/**
 * Library editor review of law texts: Acts and the Constitution (LIB-1 "new and live-lookup sources").
 *  - list: shared Acts and the Constitution, a page at a time (keyset by kind and title), by tab and words, with the
 *    sections held and the section numbers missing between 1 and the last (`sources.missing_sections`, kept when the
 *    text is read, so a reading fault such as Hindu Succession's lost ss. 7–14 shows at once and can be filtered);
 *  - approve: a text a gap lookup loaded by itself is the right Act and edition: provisional → live;
 *  - checked: an official text that went live on loading has been sampled (its review item closes; nothing else);
 *  - removing and putting back are the generic `retireSource` / `restoreSource` (services/review/index.ts).
 * Runs as the editor (RLS).
 */
import type pg from 'pg';
import { libraryActName, sameAct } from '@nyaai/legal';
import type {
  AddFromIndiaCode,
  IndiaCodeCandidates,
  LawText,
  LawTextItem,
  LawTextList,
  LawTextTab,
} from '@nyaai/shared';
import { keyColumns, keysetOf, keysetSql, type KeysetPage, type SortKey } from '../../lib/page.ts';
import type { IndiaCode } from '../india-code/index.ts';
import { AppError } from '../../errors.ts';
import { approveSource, REMOVED_NOTE, resolveQueueItem } from './index.ts';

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
  sections: number;
  missing_sections: number[];
  open_review: boolean;
  by_lookup: boolean;
  removed_reason: string | null;
}

const COLUMNS = `s.id, s.type, s.title, s.act_name, s.act_year, s.origin, s.status, s.url, s.fetched_at, s.missing_sections,
  (select count(distinct coalesce(k.section, k.article))::int from chunks k where k.source_id = s.id and k.parent_id is null
     and coalesce(k.section, k.article) is not null) as sections,
  exists (select 1 from review_queue q where q.ref_id = s.id and q.kind = 'provisional_source'
            and q.state in ('open', 'in_progress')) as open_review,
  exists (select 1 from library_gaps g where s.id = any(g.loaded_source_ids)) as by_lookup,
  ${REMOVED_NOTE} as removed_reason`;

function toItem(r: Row): LawTextItem {
  return {
    id: r.id,
    type: r.type,
    title: r.title,
    actName: r.act_name,
    actYear: r.act_year,
    origin: r.origin,
    status: r.status,
    sections: r.sections,
    missingSections: r.missing_sections,
    checked: r.status === 'live' && !r.open_review,
    loadedByLookup: r.by_lookup,
    fetchedAt: r.fetched_at?.toISOString() ?? null,
    note: r.removed_reason,
  };
}

/** Nothing left to do: live, and no open review item (approved, or sampled). A SQL expression on `s`. */
const OPEN_REVIEW = `exists (select 1 from review_queue q where q.ref_id = s.id and q.kind = 'provisional_source'
  and q.state in ('open', 'in_progress'))`;
/** A law text still to check: not live yet, not sampled, or missing sections. One rule, for the list and the home. */
export const LAW_TEXT_TODO = `(s.status <> 'live' or ${OPEN_REVIEW} or cardinality(s.missing_sections) > 0)`;

const LAW_TABS: Record<LawTextTab, string> = {
  todo: `s.status <> 'retired' and ${LAW_TEXT_TODO}`,
  done: `s.status <> 'retired' and not ${LAW_TEXT_TODO}`,
  all: `s.status <> 'retired'`,
  removed: `s.status = 'retired'`,
};
const LAW_ORDER: SortKey[] = [
  { expr: 's.type::text', dir: 'asc' },
  { expr: 's.title', dir: 'asc' },
  { expr: 's.id', dir: 'asc' },
];

/**
 * Shared law texts, a page at a time: Acts by title, then the Constitution. A tab (still to check, done, all not
 * removed, removed) and words in the title or short name; each tab's size for the same words comes with every page.
 */
export async function listLawTexts(
  c: pg.PoolClient,
  query: { tab: LawTextTab; q?: string | undefined },
  page: KeysetPage,
): Promise<LawTextList> {
  const base = `from sources s
        where s.type::text = any($1) and s.visibility = 'shared' and s.content_hash not like 'pending:%'
          and ($2::text is null or s.title ilike '%' || $2 || '%' or s.act_name ilike '%' || $2 || '%')`;
  const words = query.q || null;
  const k = keysetSql(LAW_ORDER, page, 3);
  const rows = (
    await c.query<Row>(
      `select ${COLUMNS}${keyColumns(LAW_ORDER)} ${base} and ${LAW_TABS[query.tab]} and ${k.where}${k.tail}`,
      [LAW_TYPES, words, ...k.params],
    )
  ).rows;
  const counts = (
    await c.query<LawTextList['counts']>(
      `select count(*) filter (where ${LAW_TABS.todo})::int as todo,
              count(*) filter (where ${LAW_TABS.done})::int as done,
              count(*) filter (where ${LAW_TABS.all})::int as "all",
              count(*) filter (where ${LAW_TABS.removed})::int as removed
         ${base}`,
      [LAW_TYPES, words],
    )
  ).rows[0]!;
  const { rows: shown, nextCursor } = keysetOf(rows, page, LAW_ORDER);
  return { lawTexts: shown.map(toItem), nextCursor, counts };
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

interface HeldAct {
  id: string;
  title: string;
  act_name: string | null;
  status: LawTextItem['status'];
}

/** The Acts the library holds (not removed), to say which India Code results it already has. */
async function heldActs(c: pg.PoolClient): Promise<HeldAct[]> {
  return (
    await c.query<HeldAct>(
      "select id, title, act_name, status from sources where type = 'act' and visibility = 'shared' and status <> 'retired'",
    )
  ).rows;
}

const heldFor = (held: HeldAct[], title: string) =>
  held.find((h) => sameAct(h.title, title) || (!!h.act_name && sameAct(h.act_name, libraryActName(title)))) ?? null;

/**
 * Central Acts on India Code whose title has her words, newest first, each marked if the library already holds it.
 * Only the words of a name reach India Code (the service strips anything else).
 */
export async function findOnIndiaCode(c: pg.PoolClient, indiaCode: IndiaCode, q: string): Promise<IndiaCodeCandidates> {
  const [found, held] = await Promise.all([indiaCode.findCentralActs(q), heldActs(c)]);
  return {
    candidates: found
      .sort((a, b) => (b.year ?? 0) - (a.year ?? 0) || a.title.localeCompare(b.title))
      .map((a) => {
        const h = heldFor(held, a.title);
        return {
          itemId: a.itemId,
          title: a.title,
          year: a.year,
          actNumber: a.actNumber,
          repealed: a.repealed,
          pageUrl: a.pageUrl,
          held: h ? { id: h.id, title: h.title, status: h.status } : null,
        };
      }),
  };
}

/**
 * The Act she chose on India Code becomes a library source waiting to load (the worker reads its official English PDF;
 * a person chose it, so it goes live like a course pack's Acts). Refused when the library already holds the Act or
 * India Code has no English PDF for it. Returns the new source's id.
 */
export async function addFromIndiaCode(c: pg.PoolClient, indiaCode: IndiaCode, act: AddFromIndiaCode): Promise<string> {
  const held = heldFor(await heldActs(c), act.title);
  if (held) throw new AppError('ALREADY_IN_LIBRARY', `The library already holds ${held.title}.`, { sourceId: held.id });
  const pdf = await indiaCode.englishPdf(act.itemId);
  if (!pdf) throw new AppError('VALIDATION_FAILED', 'India Code has no English copy of this Act to load.');
  return (
    await c.query<{ id: string }>(
      `insert into sources (college_id, visibility, type, origin, title, act_name, act_year, url, content_hash)
       values (global_college(), 'shared', 'act', 'india_code', $1, $2, $3, $4, 'pending:' || gen_random_uuid())
       returning id`,
      [act.title, libraryActName(act.title), act.year, pdf],
    )
  ).rows[0]!.id;
}

/** "Finish again" is for a source of the shared library left in "processing" with its text already split. */
export async function assertFinishable(c: pg.PoolClient, id: string): Promise<void> {
  const s = (
    await c.query<{ status: string; chunks: number }>(
      `select s.status, (select count(*)::int from chunks k where k.source_id = s.id) as chunks
         from sources s where s.id = $1 and s.visibility = 'shared'`,
      [id],
    )
  ).rows[0];
  if (!s) throw new AppError('NOT_FOUND', 'That source is not in the library.');
  if (s.status !== 'processing') throw new AppError('VALIDATION_FAILED', 'That source has already finished loading.');
  if (!s.chunks)
    throw new AppError('VALIDATION_FAILED', 'Its text was never read, so there is nothing to finish. Load it again.');
}
