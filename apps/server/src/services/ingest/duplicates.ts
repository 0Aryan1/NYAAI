/**
 * The duplicate check across the whole shared library (library plan step 6; migration 0026). It runs as a sweep
 * (`pnpm library duplicates`) and, for one source, at the end of every load (finishSource). Each pair found is
 * recorded in duplicate_pairs with what found it; the copy not kept gets sources.maybe_same_as, which is the
 * "is this the same case?" question on the review screen. Nothing is merged or removed here: the editor decides, and a
 * pair she has called "different" is never asked again.
 */
import { parseCitations, pickKeep, samePartiesSameDay, type DuplicateSignal, type WorkForKeep } from '@nyaai/legal';
import type pg from 'pg';

type Db = pg.Pool | pg.PoolClient;

export interface DuplicatePair {
  keepId: string;
  otherId: string;
  signals: DuplicateSignal[];
  /** same_text: the share of the shorter work's paragraphs found in the other. */
  overlap: number | null;
}

/** Shared works that count: not removed, not half-loaded, not a teacher's own upload. */
const IN_LIBRARY = `s.visibility = 'shared' and s.status not in ('retired', 'processing')`;
/** At least this share of the shorter work's paragraphs (of 80+ characters), and at least this many. */
const TEXT_OVERLAP = 0.5;
const TEXT_MIN_SHARED = 3;

/** Every pair the library may hold twice; with `sourceId`, only pairs with that source. */
export async function findDuplicates(db: Db, opts: { sourceId?: string } = {}): Promise<DuplicatePair[]> {
  const only = opts.sourceId ?? null;
  const found = new Map<string, { a: string; b: string; signals: Set<DuplicateSignal>; overlap: number | null }>();
  const add = (a: string, b: string, signal: DuplicateSignal, overlap: number | null = null) => {
    if (a === b) return;
    const [x, y] = a < b ? [a, b] : [b, a];
    const key = `${x}:${y}`;
    const p = found.get(key) ?? { a: x, b: y, signals: new Set(), overlap: null };
    p.signals.add(signal);
    if (overlap != null) p.overlap = Math.max(p.overlap ?? 0, overlap);
    found.set(key, p);
  };

  // 1. The same original file: the source's own hash or a kept copy's.
  for (const r of (
    await db.query<{ a: string; b: string }>(
      `with h as (
         select s.id as sid, s.content_hash as h from sources s where ${IN_LIBRARY} and s.content_hash not like 'pending:%'
         union
         select c.source_id, c.content_hash from source_copies c join sources s on s.id = c.source_id where ${IN_LIBRARY})
       select distinct x.sid as a, y.sid as b from h x join h y on x.h = y.h and x.sid < y.sid
        where $1::uuid is null or $1::uuid in (x.sid, y.sid)`,
      [only],
    )
  ).rows)
    add(r.a, r.b, 'same_file');

  // 2. The same paragraphs, word for word (one judgment filed under two connected matters; one Act loaded twice).
  // Compared by each paragraph's stored key (`chunks.para_key`, migration 0037: case and spacing ignored, paragraphs
  // of 80+ characters), read from its index, never recomputed: for one source, its own keys are looked up (a few
  // hundred lookups at any library size); for the whole library, every key once.
  for (const r of (
    await db.query<{ a: string; b: string; overlap: number }>(
      `with mine as (
         select distinct c.source_id as sid, s.type, c.para_key as k
           from chunks c join sources s on s.id = c.source_id
          where ${IN_LIBRARY} and c.status <> 'retired' and c.para_key is not null
            and ($1::uuid is null or s.id = $1::uuid)),
       other as (
         select distinct c.source_id as sid, s.type, m.k
           from mine m
           cross join lateral (
             -- offset 0 keeps this one index lookup per key: the planner over-estimates the rows a key matches and
             -- would otherwise read every paragraph to hash-join them.
             select c.source_id from chunks c where c.para_key = m.k and c.status <> 'retired' offset 0) c
           join sources s on s.id = c.source_id
          where $1::uuid is not null and ${IN_LIBRARY}
         union all
         select sid, type, k from mine where $1::uuid is null),
       shared as (
         select m.sid as a, o.sid as b, count(*) as n
           from mine m join other o on o.k = m.k and o.type = m.type and o.sid <> m.sid
          where $1::uuid is not null or m.sid < o.sid
          group by 1, 2),
       size as (
         select c.source_id as sid, count(distinct c.para_key) as n from chunks c
          where c.status <> 'retired' and c.para_key is not null
            and c.source_id in (select a from shared union select b from shared)
          group by 1)
       select sh.a, sh.b, (sh.n::float / least(x.n, y.n))::float as overlap
         from shared sh join size x on x.sid = sh.a join size y on y.sid = sh.b
        where sh.n >= ${TEXT_MIN_SHARED} and sh.n::float / least(x.n, y.n) >= ${TEXT_OVERLAP}`,
      [only],
    )
  ).rows)
    add(r.a, r.b, 'same_text', Math.min(1, Number(r.overlap)));

  // 3. A shared identifier (filled from step 7 on) or a shared law-report citation.
  for (const r of (
    await db.query<{ a: string; b: string }>(
      `select distinct x.source_id as a, y.source_id as b
         from source_identifiers x join source_identifiers y
           on x.scheme = y.scheme and x.normalized = y.normalized and x.source_id < y.source_id
         join sources s on s.id = x.source_id join sources t on t.id = y.source_id
        where s.visibility = 'shared' and s.status not in ('retired', 'processing')
          and t.visibility = 'shared' and t.status not in ('retired', 'processing')
          and ($1::uuid is null or $1::uuid in (x.source_id, y.source_id))`,
      [only],
    )
  ).rows)
    add(r.a, r.b, 'same_citation');

  const judgments = (
    await db.query<{ id: string; title: string; decided_on: string | null; court_level: string | null; cites: string }>(
      `select s.id, s.title, to_char(s.decided_on, 'YYYY-MM-DD') as decided_on, s.court_level,
              concat_ws('; ', s.citation, (select string_agg(c.citation, '; ') from source_copies c where c.source_id = s.id)) as cites
         from sources s where s.type = 'judgment' and ${IN_LIBRARY}`,
    )
  ).rows;
  const byKey = new Map<string, string[]>();
  for (const j of judgments)
    for (const k of parseCitations(j.cites, { supremeCourt: j.court_level === 'supreme_court' }).map(
      (i) => `${i.scheme}:${i.normalized}`,
    ))
      byKey.set(k, [...(byKey.get(k) ?? []), j.id]);
  for (const ids of byKey.values())
    for (let i = 0; i < ids.length; i++)
      for (let k = i + 1; k < ids.length; k++)
        if (!only || ids[i] === only || ids[k] === only) add(ids[i]!, ids[k]!, 'same_citation');

  // 4. Judgments: the same parties, decided the same day.
  for (const [a, b] of samePartiesSameDay(
    judgments.map((j) => ({ id: j.id, title: j.title, decidedOn: j.decided_on, courtLevel: j.court_level })),
    only ?? undefined,
  ))
    add(a, b, 'same_parties_date');

  // 5. Laws: the same Act and year (the name without "The", punctuation or the year), or a second Constitution
  //    (its versions are units of one work, never two works).
  for (const r of (
    await db.query<{ a: string; b: string }>(
      `with w as (
         select s.id, s.type, s.act_year,
                case when s.type = 'constitution' then 'constitution'
                     else trim(regexp_replace(regexp_replace(lower(coalesce(s.act_name, s.title)), '\\m(the|\\d{4})\\M', ' ', 'g'),
                                              '[^a-z0-9]+', ' ', 'g')) end as name
           from sources s
          where s.type in ('act', 'constitution', 'amending_act', 'rule', 'regulation') and ${IN_LIBRARY})
       select x.id as a, y.id as b from w x join w y
         on x.id < y.id and x.type = y.type and x.name = y.name and x.act_year is not distinct from y.act_year
        where $1::uuid is null or $1::uuid in (x.id, y.id)`,
      [only],
    )
  ).rows)
    add(r.a, r.b, 'same_act');

  // 6. Everything else (reports, debates, papers, circulars): the same title and date.
  for (const r of (
    await db.query<{ a: string; b: string }>(
      `with w as (
         select s.id, s.type, s.dated_on, trim(regexp_replace(lower(s.title), '[^a-z0-9]+', ' ', 'g')) as name
           from sources s
          where s.type not in ('judgment', 'act', 'constitution', 'amending_act', 'rule', 'regulation')
            and s.dated_on is not null and ${IN_LIBRARY})
       select x.id as a, y.id as b from w x join w y
         on x.id < y.id and x.type = y.type and x.name = y.name and x.dated_on = y.dated_on
        where $1::uuid is null or $1::uuid in (x.id, y.id)`,
      [only],
    )
  ).rows)
    add(r.a, r.b, 'same_title_date');

  if (!found.size) return [];
  const works = new Map(
    (
      await db.query<{ id: string; status: string; origin: string; created_at: Date }>(
        'select id, status::text, origin::text, created_at from sources where id = any($1::uuid[])',
        [[...new Set([...found.values()].flatMap((p) => [p.a, p.b]))]],
      )
    ).rows.map((w): [string, WorkForKeep] => [
      w.id,
      { id: w.id, status: w.status, origin: w.origin, createdAt: w.created_at.toISOString() },
    ]),
  );
  return [...found.values()].map((p) => {
    const { keep, other } = pickKeep(works.get(p.a)!, works.get(p.b)!);
    return { keepId: keep.id, otherId: other.id, signals: [...p.signals].sort(), overlap: p.overlap };
  });
}

export interface RecordResult {
  /** Pairs seen for the first time. */
  added: number;
  /** Open pairs that gained a signal. */
  updated: number;
  /** Pairs the editor already answered (not asked again). */
  answered: number;
  /** Sources that now carry the question. */
  asked: number;
}

/**
 * Records the pairs and asks the editor about each open one: the copy not kept gets maybe_same_as unless it already
 * carries an open question (one question at a time; the next is asked when she answers, see nextSameCaseQuestion).
 * Run as the library role.
 */
export async function recordDuplicates(db: Db, pairs: DuplicatePair[]): Promise<RecordResult> {
  const out: RecordResult = { added: 0, updated: 0, answered: 0, asked: 0 };
  for (const p of pairs) {
    const r = (
      await db.query<{ verdict: string; inserted: boolean; changed: boolean }>(
        `with old as (
           select signals from duplicate_pairs
            where least(keep_id, other_id) = least($1::uuid, $2::uuid) and greatest(keep_id, other_id) = greatest($1::uuid, $2::uuid))
         insert into duplicate_pairs (keep_id, other_id, signals, overlap) values ($1, $2, $3, $4)
         on conflict (least(keep_id, other_id), greatest(keep_id, other_id)) do update
           set signals = array(select distinct unnest(duplicate_pairs.signals || excluded.signals) order by 1),
               overlap = coalesce(greatest(duplicate_pairs.overlap, excluded.overlap), duplicate_pairs.overlap, excluded.overlap)
           where duplicate_pairs.verdict = 'open'
         returning verdict, (xmax = 0) as inserted,
                   coalesce((select not (signals @> $3::text[]) from old), true) as changed`,
        [p.keepId, p.otherId, p.signals, p.overlap],
      )
    ).rows[0];
    if (!r) {
      out.answered++;
      continue;
    }
    if (r.inserted) out.added++;
    else if (r.changed) out.updated++;
    const pair = (
      await db.query<{ keep_id: string; other_id: string }>(
        `select keep_id, other_id from duplicate_pairs
          where least(keep_id, other_id) = least($1::uuid, $2::uuid) and greatest(keep_id, other_id) = greatest($1::uuid, $2::uuid)`,
        [p.keepId, p.otherId],
      )
    ).rows[0]!;
    out.asked += await askAbout(db, pair.other_id, pair.keep_id);
  }
  return out;
}

/** Puts the question on `other` unless it already has an open one (about a copy still in the library). */
async function askAbout(db: Db, other: string, keep: string): Promise<number> {
  const r = await db.query(
    `update sources s set maybe_same_as = $2
      where s.id = $1 and s.status <> 'retired'
        and (s.maybe_same_as is null
             or not exists (select 1 from sources m where m.id = s.maybe_same_as and m.status <> 'retired'))`,
    [other, keep],
  );
  return r.rowCount ?? 0;
}

/** The whole check, or one source's: find, record, ask. */
export async function checkDuplicates(db: Db, opts: { sourceId?: string } = {}) {
  const pairs = await findDuplicates(db, opts);
  return { pairs, ...(await recordDuplicates(db, pairs)) };
}
