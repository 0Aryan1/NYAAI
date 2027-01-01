/**
 * The citation map (library plan step 18; migration 0038): which judgment cites which, and which Article each one
 * applies. Free: read by code from what the library already holds, no model.
 *
 * `buildLinks` writes one judgment's links, replacing the ones it wrote before (a link the editor confirmed or
 * rejected is kept as she left it):
 * - cites, editorial: the official report's own list of cases cited (re-read from the stored PDF), with every report
 *   number printed for each case, the reporter's word ("relied on") and, in the older form, the paragraph;
 * - cites, code: every citation in the court's paragraphs, so a link says where; one that is also in the report's
 *   list takes that case's other report numbers and the reporter's word, but not its name: the words around the
 *   citation must name the case themselves;
 * - applies: the Constitution's Articles, from the headnote and keywords (editorial) and the paragraphs (code). A
 *   reference counts only when the text ties it to the Constitution, or it is bare and this judgment ties that same
 *   Article to the Constitution in its own paragraph, or more often than to anything else (`settleArticles`); and the
 *   Acts the report lists.
 *
 * `matchLinks` points each citation at the held judgment it names, with two keys: a report number the held judgment
 * carries (its own, or one printed beside it for the same case anywhere in the map), and its parties named by the
 * report's entry or a party named in the words around the citation.
 * Anything short of both stays unmatched with its reason; nothing is matched by name alone. Run again after loads:
 * older cases loaded later (step 19) are matched then. Run as the library role.
 */
import type pg from 'pg';
import {
  articleRefs,
  citationChains,
  findCitations,
  headLinesOf,
  oneCase,
  partyNamedIn,
  readFrontMatter,
  sameParties,
  settleArticles,
  type ArticleRef,
  type FrontMatter,
  type Identifier,
  type PdfLines,
} from '@nyaai/legal';
import type { Storage } from '../storage/index.ts';
import { pdfLines } from './extract.ts';

type Db = pg.Pool | pg.PoolClient;

export interface LinksDeps {
  library: pg.Pool;
  storage: Storage;
}

interface NewLink {
  kind: 'cites' | 'applies';
  foundBy: 'editorial' | 'code';
  fromChunk: string | null;
  toText: string;
  toIds: Identifier[];
  citedName: string | null;
  context: string | null;
  treatment: string | null;
  toKey: string | null;
  toSource: string | null;
  toUnit: string | null;
}

export interface LinksResult {
  status: 'built' | 'not_a_judgment';
  /** The report's lists were read (an official PDF with them). */
  frontMatter: boolean;
  citesListed: number;
  citesInText: number;
  articles: number;
  acts: number;
  /** Bare Article references left unlinked: this judgment never ties them to the Constitution. */
  unsettled: number;
}

const idKey = (i: { scheme: string; normalized: string }) => `${i.scheme}:${i.normalized}`;
const CONTEXT_BEFORE = 300;
const CONTEXT_AFTER = 60;
const CONTEXT_MAX = 2000;
const clip = (s: string) => (s.length > CONTEXT_MAX ? s.slice(0, CONTEXT_MAX) : s);

interface ChunkRow {
  id: string;
  seq: number;
  kind: string;
  part: string | null;
  para_no: string | null;
  para_no_source: string | null;
  judge: string | null;
  text: string;
}

/** The paragraph the report names ("Para 14", "Para 3.1"): its printed number, else the paragraph that opens with it,
 * else its parent ("3" for "3.1", "8" for "8(ii)"). Only when one paragraph (or the blocks of one) answers. */
function paraChunk(chunks: ChunkRow[], para: string): ChunkRow | null {
  const body = chunks.filter((c) => c.part === 'judgment');
  const esc = para.replace(/\./g, '\\.');
  const tries: ((c: ChunkRow) => boolean)[] = [
    (c) => c.para_no === para && c.para_no_source === 'court',
    (c) => new RegExp(`^\\(?${esc}[.)]?(?:\\s|$)`).test(c.text),
    (c) => /[.(]/.test(para) && c.para_no === para.split(/[.(]/)[0] && c.para_no_source === 'court',
  ];
  for (const t of tries) {
    const hits = body.filter(t);
    if (!hits.length) continue;
    // Blocks of one paragraph share its judge; the same number in two opinions is not one paragraph.
    if (new Set(hits.map((h) => h.judge ?? '')).size > 1) return null;
    return hits.reduce((a, b) => (a.seq <= b.seq ? a : b));
  }
  return null;
}

/** The report's lists, from the stored official PDF (null for other copies, or a PDF that cannot be read). */
async function frontMatterOf(
  src: { storage_key: string | null; origin: string; title: string },
  storage: Storage,
  doc?: PdfLines,
): Promise<FrontMatter | null> {
  if (!doc) {
    if (!src.storage_key || !src.storage_key.endsWith('.pdf')) return null;
    try {
      doc = await pdfLines(await storage.get(src.storage_key));
    } catch {
      return null;
    }
  }
  return readFrontMatter(headLinesOf(doc, { caseName: src.title, decidedOn: null, court: null }));
}

/** The Constitution in use, and its Articles by unit key. */
async function constitution(db: Db): Promise<{ id: string; units: Map<string, string> } | null> {
  const src = (
    await db.query<{ id: string }>(
      `select id from sources where type = 'constitution' and status <> 'retired' order by status = 'live' desc, created_at desc limit 1`,
    )
  ).rows[0];
  if (!src) return null;
  const units = (
    await db.query<{ unit_key: string; id: string }>(
      `select unit_key, id from chunks where source_id = $1 and unit_key is not null and status <> 'retired'`,
      [src.id],
    )
  ).rows;
  return { id: src.id, units: new Map(units.map((u) => [u.unit_key, u.id])) };
}

/** An Act the report lists, matched to a held Act by its name and year as printed ("Limitation Act, 1963"). */
async function heldActs(db: Db): Promise<Map<string, { id: string; workKey: string | null }>> {
  const rows = (
    await db.query<{ id: string; act_name: string; act_year: number; work_key: string | null }>(
      `select id, act_name, act_year, work_key from sources
        where type = 'act' and status <> 'retired' and act_name is not null and act_year is not null`,
    )
  ).rows;
  return new Map(rows.map((r) => [actKey(`${r.act_name}, ${r.act_year}`), { id: r.id, workKey: r.work_key }]));
}
const actKey = (s: string) =>
  s
    .toLowerCase()
    .replace(/^the\s+/, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/**
 * One judgment's links, written again from what the library holds. `doc`: the official PDF already read (a load just
 * read it), so it is not read twice.
 */
export async function buildLinks(
  sourceId: string,
  deps: LinksDeps,
  opts: { doc?: PdfLines; runId?: string | null } = {},
): Promise<LinksResult> {
  const { library } = deps;
  const src = (
    await library.query<{ type: string; title: string; origin: string; storage_key: string | null }>(
      'select type, title, origin, storage_key from sources where id = $1',
      [sourceId],
    )
  ).rows[0];
  if (!src) throw new Error(`source ${sourceId} not found`);
  const empty = { frontMatter: false, citesListed: 0, citesInText: 0, articles: 0, acts: 0, unsettled: 0 };
  if (src.type !== 'judgment') return { status: 'not_a_judgment', ...empty };

  const fm = await frontMatterOf(src, deps.storage, opts.doc);
  const chunks = (
    await library.query<ChunkRow>(
      `select id, seq, kind, part, para_no, para_no_source, judge, text from chunks
        where source_id = $1 and status <> 'retired' order by seq`,
      [sourceId],
    )
  ).rows;
  const own = new Set(
    (
      await library.query<{ scheme: string; normalized: string }>(
        'select scheme, normalized from source_identifiers where source_id = $1',
        [sourceId],
      )
    ).rows.map(idKey),
  );
  const notOwn = (ids: Identifier[]) => !ids.some((i) => own.has(idKey(i)));
  const links: NewLink[] = [];

  // Cases cited, from the report's list: one link a case, or one a paragraph when the report names them.
  const listed = (fm?.casesCited ?? []).filter((c) => notOwn(c.ids));
  const byId = new Map<string, (typeof listed)[number]>();
  // Only an entry that can be one case lends its other report numbers to a citation in the text.
  for (const c of listed) if (oneCase(c.ids)) for (const i of c.ids) byId.set(idKey(i), c);
  for (const c of listed) {
    const base = {
      kind: 'cites' as const,
      foundBy: 'editorial' as const,
      toText: c.printed,
      toIds: c.ids,
      citedName: c.name,
      treatment: c.treatment,
      toKey: null,
      toSource: null,
      toUnit: null,
    };
    const paras = c.paras.map((p) => paraChunk(chunks, p)).filter((p): p is ChunkRow => p !== null);
    if (!paras.length) links.push({ ...base, fromChunk: null, context: null });
    for (const p of new Map(paras.map((p) => [p.id, p])).values())
      links.push({ ...base, fromChunk: p.id, context: clip(p.text) });
  }

  // Citations in the court's paragraphs, one case per chain of report numbers joined by ":" (`citationChains`).
  let inText = 0;
  for (const ch of chunks) {
    if (ch.part !== 'judgment') continue;
    const groups = citationChains(ch.text, findCitations(ch.text, { supremeCourt: true }));
    const seen = new Set<string>();
    for (const g of groups) {
      const ids = g.map(({ scheme, value, normalized }) => ({ scheme, value, normalized }));
      if (!notOwn(ids)) continue;
      const entry = ids.map((i) => byId.get(idKey(i))).find(Boolean);
      const allIds = new Map(ids.map((i) => [idKey(i), i]));
      for (const i of entry?.ids ?? []) if (!allIds.has(idKey(i))) allIds.set(idKey(i), i);
      const key = [...allIds.keys()].sort().join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      const start = g[0]!.index;
      const end = g[g.length - 1]!.end;
      links.push({
        kind: 'cites',
        foundBy: 'code',
        fromChunk: ch.id,
        toText: ch.text.slice(start, end).replace(/\s+/g, ' '),
        toIds: [...allIds.values()],
        // Never the list's name: the text must name the case itself, or a misprinted number would borrow it.
        citedName: null,
        context: ch.text.slice(Math.max(0, start - CONTEXT_BEFORE), end + CONTEXT_AFTER),
        treatment: entry?.treatment ?? null,
        toKey: null,
        toSource: null,
        toUnit: null,
      });
      inText++;
    }
  }

  // Articles of the Constitution: headnote and keywords (the reporter's), then the court's paragraphs.
  const cons = await constitution(library);
  const refs: { ref: ArticleRef; chunk: string | null; foundBy: 'editorial' | 'code' }[] = [];
  for (const ch of chunks) {
    if (ch.part !== 'judgment' && ch.kind !== 'headnote') continue;
    const foundBy = ch.kind === 'headnote' ? 'editorial' : 'code';
    for (const ref of articleRefs(ch.text)) refs.push({ ref, chunk: ch.id, foundBy });
  }
  for (const k of fm?.keywords ?? [])
    for (const ref of articleRefs(k, { listItem: true })) refs.push({ ref, chunk: null, foundBy: 'editorial' });
  const settled = settleArticles(refs.map(({ ref, chunk }, i) => ({ ...ref, group: chunk ?? `keyword:${i}` })));
  let articles = 0;
  let unsettled = 0;
  const applied = new Set<string>();
  for (const [i, { ref, chunk, foundBy }] of refs.entries()) {
    if (settled[i] === 'other') continue;
    if (settled[i] === null) {
      unsettled++;
      continue;
    }
    const key = `${chunk ?? 'list'}|${ref.article}`;
    if (applied.has(key)) continue;
    applied.add(key);
    const toKey = `in/constitution/art/${ref.article.toLowerCase()}`;
    links.push({
      kind: 'applies',
      foundBy,
      fromChunk: chunk,
      toText: ref.printed,
      toIds: [],
      citedName: null,
      context: null,
      treatment: null,
      toKey,
      toSource: cons?.id ?? null,
      toUnit: cons?.units.get(toKey) ?? null,
    });
    articles++;
  }

  // The Acts the report lists, matched to a held Act by name and year.
  const acts = fm?.acts.length ? await heldActs(library) : new Map();
  for (const act of fm?.acts ?? []) {
    const isConstitution = /^(?:the\s+)?constitution of india$/i.test(act.trim());
    const held = isConstitution ? null : acts.get(actKey(act));
    links.push({
      kind: 'applies',
      foundBy: 'editorial',
      fromChunk: null,
      toText: act,
      toIds: [],
      citedName: null,
      context: null,
      treatment: null,
      toKey: isConstitution ? 'in/constitution' : (held?.workKey ?? null),
      toSource: isConstitution ? (cons?.id ?? null) : (held?.id ?? null),
      toUnit: null,
    });
  }

  await writeLinks(library, sourceId, links, opts.runId ?? null);
  return {
    status: 'built',
    frontMatter: !!fm && (fm.casesCited.length > 0 || fm.acts.length > 0 || fm.keywords.length > 0),
    citesListed: listed.length,
    citesInText: inText,
    articles,
    acts: fm?.acts.length ?? 0,
    unsettled,
  };
}

/** Replace the links code and the report gave this judgment; the editor's confirmed or rejected ones stay. */
async function writeLinks(library: pg.Pool, sourceId: string, links: NewLink[], runId: string | null) {
  const client = await library.connect();
  try {
    await client.query('begin');
    await client.query(
      `delete from source_links where from_source = $1 and found_by in ('editorial', 'code')
          and confirmed_at is null and rejected_at is null`,
      [sourceId],
    );
    const kept = new Set(
      (
        await client.query<{ k: string }>(
          `select kind || '|' || found_by || '|' || coalesce(from_chunk::text, '') || '|' || to_text as k
             from source_links where from_source = $1`,
          [sourceId],
        )
      ).rows.map((r) => r.k),
    );
    const fresh = links.filter((l) => !kept.has(`${l.kind}|${l.foundBy}|${l.fromChunk ?? ''}|${l.toText}`));
    if (fresh.length)
      await client.query(
        `insert into source_links (college_id, from_source, from_chunk, to_source, to_unit, to_text, to_ids, to_key,
                                   kind, printed_treatment, found_by, cited_name, context, load_run_id, unresolved)
         select global_college(), $1, x.from_chunk, x.to_source, x.to_unit, x.to_text, x.to_ids, x.to_key,
                x.kind, x.treatment, x.found_by, x.cited_name, x.context, $3,
                case when x.kind = 'applies' and x.to_source is null then 'not_held' end
           from jsonb_to_recordset($2::jsonb) as x(from_chunk uuid, to_source uuid, to_unit uuid, to_text text,
                to_ids jsonb, to_key text, kind text, treatment text, found_by text, cited_name text, context text)`,
        [
          sourceId,
          JSON.stringify(
            fresh.map((l) => ({
              from_chunk: l.fromChunk,
              to_source: l.toSource,
              to_unit: l.toUnit,
              to_text: l.toText,
              to_ids: l.toIds.map(({ scheme, value, normalized }) => ({ scheme, value, normalized })),
              to_key: l.toKey,
              kind: l.kind,
              treatment: l.treatment,
              found_by: l.foundBy,
              cited_name: l.citedName,
              context: l.context,
            })),
          ),
          runId,
        ],
      );
    await client.query('commit');
  } catch (e) {
    await client.query('rollback').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

export interface MatchResult {
  checked: number;
  matched: number;
  unresolved: Record<string, number>;
  /** Groups of report numbers that point at more than one held judgment (a misprint or a misread): left unmatched. */
  conflicts: number;
}

/** Union-find over report numbers ("scc:2020-8-129"). */
class SameCase {
  private parent = new Map<string, string>();
  find(x: string): string {
    if (!this.parent.has(x)) this.parent.set(x, x);
    let r = x;
    while (this.parent.get(r) !== r) r = this.parent.get(r)!;
    for (let c = x; c !== r;) {
      const n = this.parent.get(c)!;
      this.parent.set(c, r);
      c = n;
    }
    return r;
  }
  join(ids: string[]) {
    for (const id of ids.slice(1)) this.parent.set(this.find(id), this.find(ids[0]!));
  }
}

/**
 * Report numbers that are one case, from everything the library holds: a held judgment's own numbers, and numbers
 * printed side by side for one case anywhere in the map ("(2020) 8 SCC 129 : [2020] 3 SCR 1"). So a case cited by
 * its SCC number is found when the library holds it under its SCR number, once any report or judgment has printed
 * the two together; the map gets better as it grows.
 */
async function sameCases(db: Db) {
  const same = new SameCase();
  const held = (
    await db.query<{ source_id: string; title: string; ids: string[] }>(
      `select s.id as source_id, s.title, array_agg(si.scheme || ':' || si.normalized) as ids
         from sources s join source_identifiers si on si.source_id = s.id
        where s.type = 'judgment' and s.status <> 'retired' group by s.id, s.title`,
    )
  ).rows;
  for (const h of held) same.join(h.ids);
  // Only the numbers, and only of citations printing more than one: the words around them are not needed here.
  const groups = (
    await db.query<{ ids: string[] }>(
      `select array(select (e->>'scheme') || ':' || (e->>'normalized') from jsonb_array_elements(to_ids) e) as ids
         from source_links where kind = 'cites' and jsonb_array_length(to_ids) > 1`,
    )
  ).rows;
  // Only a group that can be one case joins numbers (`oneCase`): one misread entry must not join two cases.
  for (const { ids } of groups)
    if (oneCase(ids.map((k) => ({ scheme: k.slice(0, k.indexOf(':')), normalized: k.slice(k.indexOf(':') + 1) }))))
      same.join(ids);
  // Each group's held judgments.
  const heldIn = new Map<string, Map<string, string>>();
  for (const h of held) {
    const root = same.find(h.ids[0]!);
    const m = heldIn.get(root) ?? new Map<string, string>();
    m.set(h.source_id, h.title);
    heldIn.set(root, m);
  }
  return { same, heldIn };
}

/** A citation's report numbers as `sameCases` keys them. */
const ID_KEYS = `array(select (e->>'scheme') || ':' || (e->>'normalized') from jsonb_array_elements(to_ids) e)`;

/**
 * Point each citation at the held judgment it names: both keys, or none. Key one: a report number of the citation is
 * one of a held judgment's, directly or through numbers printed together for one case (`sameCases`), and no other
 * held judgment answers. Key two: the report's name for the case agrees with the held judgment's parties
 * (`sameParties`), or the words around the citation name one of its parties (`partyNamedIn`). With `fromSources`,
 * only those judgments' citations are updated; the numbers are always read from the whole library.
 */
export async function matchLinks(db: Db, opts: { fromSources?: string[] } = {}): Promise<MatchResult> {
  const { same, heldIn } = await sameCases(db);
  const links = (
    await db.query<{
      id: string;
      from_source: string;
      cited_name: string | null;
      context: string | null;
      ids: string[];
    }>(
      `select id, from_source, cited_name, context, ${ID_KEYS} as ids from source_links
        where kind = 'cites' and confirmed_at is null and rejected_at is null
          and ($1::uuid[] is null or from_source = any($1))`,
      [opts.fromSources ?? null],
    )
  ).rows;
  const ids: string[] = [];
  const to: (string | null)[] = [];
  const why: (string | null)[] = [];
  const unresolved: Record<string, number> = {};
  let conflicts = 0;
  for (const r of links) {
    let target: string | null = null;
    let reason: string | null = null;
    const cands = new Map<string, string>();
    let conflicted = false;
    for (const root of new Set(r.ids.map((i) => same.find(i)))) {
      const group = heldIn.get(root);
      if (!group) continue;
      const others = [...group].filter(([id]) => id !== r.from_source);
      if (others.length > 1) conflicted = true;
      for (const [id, title] of others) cands.set(id, title);
    }
    if (conflicted) conflicts++;
    if (!r.ids.length) reason = 'no_ids';
    else if (!cands.size) reason = 'not_held';
    else if (cands.size > 1) reason = 'ambiguous';
    else {
      const [id, title] = [...cands][0]!;
      const agrees =
        (r.cited_name !== null && sameParties(r.cited_name, title)) ||
        (r.context !== null && partyNamedIn(title, r.context));
      if (agrees) target = id;
      else reason = r.cited_name || r.context ? 'name_differs' : 'no_name';
    }
    if (reason) unresolved[reason] = (unresolved[reason] ?? 0) + 1;
    ids.push(r.id);
    to.push(target);
    why.push(reason);
  }
  for (let i = 0; i < ids.length; i += 5000)
    await db.query(
      `update source_links l set to_source = x.to_source, unresolved = x.why
         from unnest($1::uuid[], $2::uuid[], $3::text[]) as x(id, to_source, why)
        where l.id = x.id and (l.to_source is distinct from x.to_source or l.unresolved is distinct from x.why)`,
      [ids.slice(i, i + 5000), to.slice(i, i + 5000), why.slice(i, i + 5000)],
    );
  return { checked: ids.length, matched: to.filter(Boolean).length, unresolved, conflicts };
}

export interface MissingWork extends CitedWork {
  /** Of the judgments citing it, those that apply an Article of the Constitution (Constitutional Law first). */
  citedByConstitutional: number;
  /** Which court, from its report numbers: an SC series, a High Court's, or not known. */
  court: 'supreme_court' | 'high_court' | 'unknown';
  /** How many judgments print each of its report numbers: which decision of a matter they mean (TMA Pai: 1993's
   * order or 2002's judgment). */
  idCites: Record<string, number>;
  /** A Supreme Court case of 2018 or later: most likely held already under another number, not truly missing. */
  probablyHeld: boolean;
  /** The reporters' words printed for it, counted ("relied on": 12, "overruled": 1). A hint, not its status. */
  treatments: Record<string, number>;
}

/** A case's name as reports print it: the most frequent that looks like a case ("X v. Y", "In re …"). */
const bestName = (names: Map<string, number>): string | null => {
  const sorted = [...names].sort((a, b) => b[1] - a[1]).map(([n]) => n);
  return sorted.find((n) => /\s(?:v\.?|vs\.?|versus)\s|^in\s+re\b/i.test(n)) ?? sorted[0] ?? null;
};

/** The court a case's report numbers belong to ("air:1965-p&h-260" a High Court's; "scr:…" the Supreme Court's). */
const courtOf = (ids: string[]): MissingWork['court'] => {
  const sc = ids.some(
    (i) =>
      /^(?:scr|scc|neutral):/.test(i) ||
      /^air:\d{4}-sc-/.test(i) ||
      /^other_report:(?:scale|jt)-/.test(i) ||
      /^other_report:(?:scconline|aironline)-\d{4}-sc-/.test(i),
  );
  if (sc) return 'supreme_court';
  return ids.some((i) => /^air:\d{4}-/.test(i) || /^other_report:(?:scconline|aironline)-/.test(i))
    ? 'high_court'
    : 'unknown';
};

/**
 * Every case the library's judgments cite and the library does not hold (step 19's list), one row a case: report
 * numbers printed together anywhere in the map count as one case (`sameCases`). Ordered for Constitutional Law:
 * by the judgments citing it that apply an Article of the Constitution, then by all citing it.
 */
export async function missingWorks(db: Db): Promise<MissingWork[]> {
  const { same } = await sameCases(db);
  const links = (
    await db.query<{ from_source: string; cited_name: string | null; treatment: string | null; ids: string[] }>(
      `select from_source, cited_name, printed_treatment as treatment, ${ID_KEYS} as ids
         from source_links where kind = 'cites' and unresolved = 'not_held'`,
    )
  ).rows;
  const constitutional = new Set(
    (
      await db.query<{ id: string }>(
        `select distinct from_source as id from source_links
          where kind = 'applies' and to_key like 'in/constitution/art/%' and rejected_at is null`,
      )
    ).rows.map((r) => r.id),
  );
  const works = new Map<
    string,
    {
      names: Map<string, number>;
      ids: Set<string>;
      by: Set<string>;
      idBy: Map<string, Set<string>>;
      treatments: Map<string, Set<string>>;
    }
  >();
  for (const r of links) {
    if (!r.ids.length) continue;
    const root = same.find(r.ids[0]!);
    const w = works.get(root) ?? {
      names: new Map(),
      ids: new Set(),
      by: new Set(),
      idBy: new Map(),
      treatments: new Map(),
    };
    works.set(root, w);
    for (const id of r.ids) {
      w.ids.add(id);
      w.idBy.set(id, (w.idBy.get(id) ?? new Set()).add(r.from_source));
    }
    w.by.add(r.from_source);
    if (r.cited_name) w.names.set(r.cited_name, (w.names.get(r.cited_name) ?? 0) + 1);
    if (r.treatment) {
      const t = r.treatment.toLowerCase();
      w.treatments.set(t, (w.treatments.get(t) ?? new Set()).add(r.from_source));
    }
  }
  // Rows the numbers alone kept apart (a misprinted number beside a good one makes `sameCases` distrust the group)
  // are one case when they share a report number and their names agree: two keys, as everywhere in the map.
  const list = [...works.values()];
  const parent = list.map((_, i) => i);
  const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i]!)));
  const byId = new Map<string, number[]>();
  list.forEach((w, i) => w.ids.forEach((id) => byId.set(id, [...(byId.get(id) ?? []), i])));
  for (const group of byId.values())
    for (const i of group.slice(1)) {
      const [a, b] = [bestName(list[group[0]!]!.names), bestName(list[i]!.names)];
      // The strict name test here (not `namesAgree`'s shared word): joining two rows is not checked again later.
      if (a && b && (sameParties(a, b) || partyNamedIn(a, b) || partyNamedIn(b, a))) parent[root(i)] = root(group[0]!);
    }
  const merged = new Map<number, (typeof list)[number]>();
  list.forEach((w, i) => {
    const r = root(i);
    const into = merged.get(r);
    if (!into) return void merged.set(r, w);
    w.ids.forEach((id) => into.ids.add(id));
    w.by.forEach((id) => into.by.add(id));
    w.idBy.forEach((by, id) => into.idBy.set(id, new Set([...(into.idBy.get(id) ?? []), ...by])));
    w.names.forEach((n, name) => into.names.set(name, (into.names.get(name) ?? 0) + n));
    w.treatments.forEach((by, t) => into.treatments.set(t, new Set([...(into.treatments.get(t) ?? []), ...by])));
  });
  return [...merged.values()]
    .map((w) => {
      const ids = [...w.ids].sort();
      const year = earliestYear(ids);
      const court = courtOf(ids);
      return {
        name: bestName(w.names),
        ids,
        citedBy: w.by.size,
        idCites: Object.fromEntries([...w.idBy].map(([id, by]) => [id, by.size])),
        year,
        citedByConstitutional: [...w.by].filter((id) => constitutional.has(id)).length,
        court,
        probablyHeld: court === 'supreme_court' && (year ?? 0) >= 2018,
        treatments: Object.fromEntries([...w.treatments].map(([t, by]) => [t, by.size])),
      };
    })
    .sort(
      (a, b) =>
        b.citedByConstitutional - a.citedByConstitutional || b.citedBy - a.citedBy || (a.year ?? 0) - (b.year ?? 0),
    );
}

/** The year in a normalized report number ("scr:1973-supp1-1", "other_report:scconline-2011-mad-2604"). */
const earliestYear = (ids: string[]): number | null => {
  const years = ids.map((i) => Number(/[:-](\d{4})-/.exec(i)?.[1])).filter((y) => y > 1800);
  return years.length ? Math.min(...years) : null;
};

export interface CitedWork {
  /** The name most often printed for it. */
  name: string | null;
  ids: string[];
  /** Judgments citing it. */
  citedBy: number;
  /** The earliest year among its report numbers. */
  year: number | null;
}

export interface LinksReport {
  judgments: number;
  withLinks: number;
  withList: number;
  cites: { foundBy: string; total: number; matched: number }[];
  unresolved: Record<string, number>;
  topHeld: { id: string; title: string; citedBy: number }[];
  /** The cases the library cites most and does not hold: the list step 19 loads from. */
  topMissing: CitedWork[];
  missingWorks: number;
  articles: { article: string; judgments: number; byReporter: number }[];
}

/**
 * What the map holds. Citations not matched to a held judgment are grouped into cited works: report numbers printed
 * together for one case (or found together in the text) join their groups, so "[1973] Supp SCR 1" and
 * "(1973) 4 SCC 225" count as one case.
 */
export async function linksReport(db: Db, opts: { top?: number } = {}): Promise<LinksReport> {
  const top = opts.top ?? 30;
  const one = async <T extends pg.QueryResultRow>(sql: string) => (await db.query<T>(sql)).rows;
  const [counts] = await one<{ judgments: number; with_links: number; with_list: number }>(
    `select (select count(*)::int from sources where type = 'judgment' and status <> 'retired') as judgments,
            (select count(distinct from_source)::int from source_links) as with_links,
            (select count(distinct from_source)::int from source_links
              where found_by = 'editorial' and (kind = 'cites' or to_key is null or to_key = 'in/constitution')) as with_list`,
  );
  const cites = await one<{ found_by: string; total: number; matched: number }>(
    `select found_by, count(*)::int as total, count(to_source)::int as matched
       from source_links where kind = 'cites' group by 1 order by 1`,
  );
  const unresolved = Object.fromEntries(
    (
      await one<{ unresolved: string; n: number }>(
        `select unresolved, count(*)::int as n from source_links where kind = 'cites' and unresolved is not null group by 1`,
      )
    ).map((r) => [r.unresolved, r.n]),
  );
  const topHeld = await one<{ id: string; title: string; cited_by: number }>(
    `select s.id, s.title, count(distinct l.from_source)::int as cited_by
       from source_links l join sources s on s.id = l.to_source
      where l.kind = 'cites' and l.rejected_at is null
      group by s.id, s.title order by cited_by desc, s.title limit ${Number(top)}`,
  );
  const articles = await one<{ article: string; judgments: number; by_reporter: number }>(
    `select substr(to_key, length('in/constitution/art/') + 1) as article,
            count(distinct from_source)::int as judgments,
            count(distinct from_source) filter (where found_by = 'editorial')::int as by_reporter
       from source_links where kind = 'applies' and to_key like 'in/constitution/art/%' and rejected_at is null
      group by 1 order by judgments desc limit ${Number(top)}`,
  );

  const missing = await missingWorks(db);
  const topMissing = missing.slice(0, top);

  return {
    judgments: counts!.judgments,
    withLinks: counts!.with_links,
    withList: counts!.with_list,
    cites: cites.map((c) => ({ foundBy: c.found_by, total: c.total, matched: c.matched })),
    unresolved,
    topHeld: topHeld.map((r) => ({ id: r.id, title: r.title, citedBy: r.cited_by })),
    topMissing,
    missingWorks: missing.length,
    articles: articles.map((a) => ({
      article: a.article.toUpperCase(),
      judgments: a.judgments,
      byReporter: a.by_reporter,
    })),
  };
}
