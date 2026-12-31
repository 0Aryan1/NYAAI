/**
 * The citation map's readers (library plan step 18; docs/library-format.md section 7). Pure: no I/O, no model.
 *
 * - `readFrontMatter` reads the official report's own lists before the court's text: the cases it cites ("Case Law
 *   Cited", from 2023; "Case Law Reference", before, which names the paragraph instead of the case), the Acts ("List
 *   of Acts") and the keywords. The reporter wrote these, so they are exact and free.
 * - `articleRefs` finds the Articles a text refers to and which instrument each belongs to. A reference counts as the
 *   Constitution's only when the text ties it there ("Article 21 of the Constitution", "Constitution of India – Art.
 *   21"); a bare "Article 21" is settled per judgment by `settleArticles`, never assumed: the Limitation Act, the
 *   Schedules of other Acts and treaties have Articles too.
 */
import { findCitations, type FoundCitation, type Identifier } from './identifiers.ts';

export interface CitedCase {
  /** The entry as printed. */
  printed: string;
  /** The case's name when the report prints it (2023 on); null when only the citation is printed. */
  name: string | null;
  ids: Identifier[];
  /** The reporter's word for how the case was used ("relied on", "referred to"). A hint, never a case's status. */
  treatment: string | null;
  /** This judgment's paragraphs that cite it, when the report says ("Para 14"). */
  paras: string[];
}

export interface FrontMatter {
  casesCited: CitedCase[];
  acts: string[];
  keywords: string[];
}

/** A heading that starts one of the report's lists, with any text after it on the same line. */
const LIST_HEADING =
  /^(Case Law Cited|Case Law Reference|Cases? Cited|List of Acts|List of Keywords|List of Citations)\b\s*:?\s*(.*)$/i;
/** Where a list ends: the next part of the report's front matter, or the court's text ("JUDGMENT", "Order"). */
const FRONT_PART =
  /^(?:Case Law Cited|Case Law Reference|Cases? Cited|List of (?:Acts|Keywords|Citations)|Case Arising From|Appearances for Parties|Headnotes?|(?:CIVIL|CRIMINAL) (?:APPELLATE|ORIGINAL) JURISDICTION|ORIGINAL JURISDICTION|EXTRAORDINARY (?:APPELLATE )?JURISDICTION|EXTRA-ORDINARY (?:APPELLATE )?JURISDICTION|J\s*U\s*D\s*G\s*M\s*E\s*N\s*T\s*$|O\s*R\s*D\s*E\s*R\s*$|JUDGMENT\s*\/\s*ORDER\b)/i;

/** Split at a separator outside brackets: "A [C.A. No. 1; dated …]; B" → "A [C.A. No. 1; dated …]", "B". */
export function splitTopLevel(text: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of text) {
    if (ch === '(' || ch === '[') depth++;
    else if ((ch === ')' || ch === ']') && depth > 0) depth--;
    if (ch === sep && depth === 0) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim()).filter(Boolean);
}

const tidy = (s: string) =>
  s
    .replace(/\s+/g, ' ')
    .replace(/^[\s,;:–—-]+|[\s,;:–—-]+$/g, '')
    .trim();

/** Where a citation starts in an entry, read or not ("AIR Online 2022 SC 2841", "2011 SCC OnLine Mad 2604"). */
const CITATION_START = /(?:\[\d{4}\]|\(\d{4}\)|\bAIR\b|\b\d{4}\s*(?:\(\d{1,2}\)\s*)?(?:INSC|SCC|SCR|SCALE|JT|AIR)\b)/;

function entryName(entry: string, ids: ReturnType<typeof findCitations>): string | null {
  const read = ids[0]?.index ?? entry.length;
  const loose = CITATION_START.exec(entry)?.index ?? entry.length;
  const name = tidy(entry.slice(0, Math.min(read, loose)));
  return /[A-Za-z]{2,}/.test(name) ? name : null;
}

/**
 * One case's report numbers are printed side by side, joined by ":" or "=" ("(2020) 8 SCC 129 : [2020] 3 SCR 1");
 * anything else between two citations (a comma, a ";", a name, nothing at all) starts another case. Judges and
 * reporters list several cases in a row, so this, not the list's punctuation, says where one case ends.
 */
export function citationChains<T extends FoundCitation>(text: string, found: T[]): T[][] {
  const chains: T[][] = [];
  for (const f of found) {
    const last = chains[chains.length - 1];
    const prev = last?.[last.length - 1];
    if (prev && /^\s*[:=]\s*$/.test(text.slice(prev.end, f.index))) last!.push(f);
    else chains.push([f]);
  }
  return chains;
}

/**
 * Whether report numbers can be one case's: at most one number in each series (SCR, SCC, AIR, the neutral citation,
 * each online or weekly reporter), and years at most one apart (a case decided in December may be reported the next
 * year). A group that fails was read from two cases run together; it is never used to treat numbers as one case.
 */
export function oneCase(ids: { scheme: string; normalized: string }[]): boolean {
  const series = new Map<string, string>();
  const years: number[] = [];
  for (const i of ids) {
    const s = i.scheme === 'other_report' ? `${i.scheme}:${i.normalized.split('-')[0]}` : i.scheme;
    if (series.has(s) && series.get(s) !== i.normalized) return false;
    series.set(s, i.normalized);
    const y = Number(/(?:^|-)(\d{4})(?=-)/.exec(i.normalized)?.[1]);
    if (y) years.push(y);
  }
  return !years.length || Math.max(...years) - Math.min(...years) <= 1;
}

const plain = (ids: FoundCitation[]): Identifier[] =>
  ids.map(({ scheme, value, normalized }) => ({ scheme, value, normalized }));

/** The cases in one list entry: one per chain of report numbers, each named by the words before it. */
function casesIn(entry: string, treatment: string | null, paras: string[]): CitedCase[] {
  const found = findCitations(entry, { supremeCourt: true });
  const chains = citationChains(entry, found);
  if (chains.length <= 1)
    return [{ printed: tidy(entry), name: entryName(entry, found), ids: plain(found), treatment, paras }];
  let from = 0;
  return chains.map((chain) => {
    const before = entry.slice(from, chain[0]!.index);
    const end = chain[chain.length - 1]!.end;
    const c = {
      printed: tidy(entry.slice(from, end)),
      name: entryName(before, []),
      ids: plain(chain),
      treatment,
      paras,
    };
    from = end;
    return c;
  });
}

/** A paragraph number as reports print it: "14", "3.1", "8(ii)", "1(11)", "12A". */
// A sub-number sits against the number and is short ("(ii)", "(11)"): "Para 14 (2005) 13 SCC 744" is a new entry.
const PARA = String.raw`\d{1,4}(?:\.\d{1,3})*(?:\((?:\d{1,2}|[A-Za-z]{1,6})\))*[A-Za-z]?`;

/** "Para 14", "Paras 12 and 13", "Paras 5, 6, 9-11" → ["14"], ["12", "13"], ["5", "6", "9", "10", "11"]. */
function parasOf(list: string): string[] {
  const out: string[] = [];
  for (const part of list.split(/\s*(?:,|&|\band\b)\s*/)) {
    const range = /^(\d{1,4})\s*(?:-|–|to)\s*(\d{1,4})$/.exec(part.trim());
    if (range && Number(range[2]) >= Number(range[1]) && Number(range[2]) - Number(range[1]) <= 30)
      for (let n = Number(range[1]); n <= Number(range[2]); n++) out.push(String(n));
    else if (new RegExp(`^${PARA}$`).test(part.trim())) out.push(part.trim().replace(/\s+/g, ''));
  }
  return [...new Set(out)];
}

/**
 * The older form: one case a line, its citation, the reporter's word and the paragraph ("[1984] 1 SCR 73 relied on
 * Para 14"). Entries end at their "Para(s) …".
 */
function readByParagraph(text: string): CitedCase[] {
  const out: CitedCase[] = [];
  const re = new RegExp(
    String.raw`(.+?)\s+Paras?\.?\s*(${PARA}(?:\s*(?:,|&|\band\b|-|–|\bto\b)\s*${PARA})*)(?=[\s.;]|$)`,
    'g',
  );
  for (const m of text.matchAll(re)) {
    const body = tidy(m[1]!);
    const ids = findCitations(body, { supremeCourt: true });
    const after = ids.length ? body.slice(ids[ids.length - 1]!.end) : body;
    const treatment = /([a-z][a-z ,/&]*?)\s*$/.exec(after)?.[1]?.trim() || null;
    // The words before "Para" belong to the last case; an entry run together with others still splits by its chains.
    const cases = casesIn(
      ids.length && treatment ? body.slice(0, body.length - after.length) : body,
      treatment,
      parasOf(m[2]!),
    );
    if (cases.length === 1) cases[0]!.printed = tidy(m[0]);
    out.push(...cases);
  }
  return out;
}

/**
 * The newer form: entries split by ";", each group closed by the reporter's word ("… – referred to. … – relied on.").
 * The word is any lower-case phrase after a spaced dash, so a new one ("held per incuriam") is read too.
 */
function readByName(text: string): CitedCase[] {
  const out: CitedCase[] = [];
  const end = /\s[–—-]\s*([a-z][a-z ,/&'-]{0,80}?)\s*(?:[.;](?=\s|$)|$)/g;
  let from = 0;
  const groups: { text: string; treatment: string | null }[] = [];
  for (const m of text.matchAll(end)) {
    groups.push({ text: text.slice(from, m.index), treatment: m[1]!.trim() });
    from = m.index + m[0].length;
  }
  if (text.slice(from).trim()) groups.push({ text: text.slice(from), treatment: null });
  for (const g of groups)
    for (const entry of splitTopLevel(g.text, ';')) {
      for (const c of casesIn(entry, g.treatment, [])) {
        // An entry is a case: a report number, or a case's name ("X v. Y", "In re …"); anything else is not one.
        if (!c.printed || (!c.ids.length && !/\s(?:v\.?|vs\.?|versus)\s|^in\s+re\b/i.test(c.printed))) continue;
        out.push(c);
      }
    }
  return out;
}

/** The report's lists, from the lines before the court's text (`headLinesOf`). */
export function readFrontMatter(headLines: string[]): FrontMatter {
  const parts = new Map<string, string[]>();
  let cur: string[] | null = null;
  for (const raw of headLines) {
    const line = raw.replace(/\s+/g, ' ').trim();
    if (!line) continue;
    const h = LIST_HEADING.exec(line);
    if (h) {
      const key = h[1]!.toLowerCase().replace(/^cases? cited$/, 'case law cited');
      cur = parts.get(key) ?? [];
      parts.set(key, cur);
      if (h[2]) cur.push(h[2]);
      continue;
    }
    if (FRONT_PART.test(line)) {
      cur = null;
      continue;
    }
    cur?.push(line);
  }
  const join = (key: string) =>
    (parts.get(key) ?? [])
      .join(' ')
      // A word broken over two lines: "Develop- ment" (a hyphenated name keeps its hyphen when no space follows).
      .replace(/([a-z])- ([a-z])/g, '$1$2')
      .replace(/\s+/g, ' ')
      .trim();
  const named = join('case law cited');
  const byPara = join('case law reference');
  const casesCited = [
    ...(named
      ? (/\bParas?\.?\s*\d/.test(named) && !/\s[–—-]\s*[a-z]/.test(named) ? readByParagraph : readByName)(named)
      : []),
    ...(byPara ? readByParagraph(byPara) : []),
  ];
  const list = (key: string) =>
    splitTopLevel(join(key), ';')
      .map((s) => tidy(s.replace(/\.$/, '')))
      .filter(Boolean);
  return { casesCited, acts: list('list of acts'), keywords: list('list of keywords') };
}

export type Instrument = 'constitution' | 'other' | null;

export interface ArticleRef {
  /** The Article, as its unit key writes it ("21", "21A", "31C"). */
  article: string;
  /** The reference as printed ("Article 19(1)(a) of the Constitution"). */
  printed: string;
  /** Whose Article: the Constitution's, another instrument's, or not said here (null). */
  instrument: Instrument;
  index: number;
}

/** "Article 21", "Articles 14, 19 and 21", "Arts.16(4-A), 16(4-B), 335", "Art. 31-C". Upper-case letters only after
 * the number, so "Article 14 and" stays 14. */
const ITEM = String.raw`\d{1,3}(?:-?[A-Z]{1,2}(?![A-Za-z]))?(?:\s?\([0-9A-Za-z-]{1,6}\))*`;
const ARTICLES = new RegExp(
  String.raw`\b(?:[Aa]rticles?|ARTICLES?|Arts?\.)\s*(${ITEM}(?:\s*(?:,|\band\b|&|\bor\b|\bto\b|/)\s*${ITEM})*)`,
  'g',
);

/**
 * The Constitution named, and not another one ("Constitution of Pakistan", "the German Constitution", "the Draft
 * Constitution") or an amending Act ("Constitution (Forty-second Amendment) Act"). `ownWords`: the phrase is the
 * instrument's own name (it followed "of the"), so a capitalised word straight before "Constitution" other than
 * "Indian" makes it another one; in the reporter's "… – Art. 21" form the words before may be the sentence's
 * ("Headnotes Constitution of India").
 */
function namesConstitution(phrase: string, ownWords: boolean): boolean {
  const at = phrase.lastIndexOf('Constitution');
  if (at < 0) return false;
  const own = phrase.slice(at);
  if (/^Constitution\s*\([^)]*\)\s*(?:Act|Order)/.test(own)) return false;
  if (/^Constitution\s+of\s+(?!India\b)[A-Z]/.test(own)) return false;
  const before = /(\S+)\s+$/.exec(phrase.slice(0, at))?.[1] ?? '';
  return !(ownWords && /^[A-Z]/.test(before) && before !== 'Indian');
}

/** The instrument named straight after the list: "… of the Constitution", "… of the Limitation Act, 1963". */
function instrumentAfter(after: string): { instrument: Instrument; text: string } | null {
  // "of" and "under" name an instrument; "in" names a case ("Article 32 in Lokniti Foundation") and "to" a range.
  const m = /^\s*,?\s*(?:of|under)\s+(?:the\s+|our\s+|this\s+|that\s+)?([A-Z][^,;:.\n]{0,80})/.exec(after);
  if (!m || /^(?:Articles?|Arts?)\b/.test(m[1]!)) return null;
  // The capitalised phrase: up to the first lower-case word other than a joining word.
  const kept: string[] = [];
  for (const w of m[1]!.split(/\s+/)) {
    if (/^[a-z]/.test(w) && !/^(?:of|and|the|for|on|to|in|&)$/.test(w)) break;
    kept.push(w);
  }
  while (kept.length && /^(?:of|and|the|for|on|to|in|&)$/.test(kept[kept.length - 1]!)) kept.pop();
  const phrase = kept.join(' ');
  if (!/[A-Z]/.test(phrase)) return null;
  const text = after.slice(0, m.index + m[0].length - m[1]!.length + phrase.length);
  return { instrument: namesConstitution(phrase, true) ? 'constitution' : 'other', text };
}

/** The instrument named just before, in the reporter's style: "Constitution of India – Art. 21", "Limitation Act,
 * 1963 – Art. 59"; in a list item also with a comma ("Limitation Act, Article 59"). */
function instrumentBefore(before: string, listItem: boolean): Instrument {
  const re = listItem
    ? /([A-Z][\w'’.()&-]*(?:\s+(?:of|and|the|for|on|to|in|&|[A-Z0-9][\w'’.()&-]*))*?)(?:,\s*\d{4})?\s*(?:,|–|—|\s-)\s*$/
    : /([A-Z][\w'’.()&-]*(?:\s+(?:of|and|the|for|on|to|in|&|[A-Z0-9][\w'’.()&-]*))*?)(?:,\s*\d{4})?\s*(?:–|—|\s-)\s*$/;
  const m = re.exec(before.slice(-120));
  if (!m) return null;
  return namesConstitution(m[1]!, false) ? 'constitution' : 'other';
}

/** "16(4-A)" → "16", "31-C" → "31C", "21A(1)" → "21A"; ranges "25 to 28" expanded (at most 30). */
function articlesOf(list: string): string[] {
  const out: string[] = [];
  const base = (s: string) => /^(\d{1,3})-?([A-Z]{0,2})/.exec(s.trim());
  const items = list.split(/\s*(?:,|\band\b|&|\bor\b|\/)\s*/);
  for (const item of items) {
    const range = /^(.+?)\s*\bto\b\s*(.+)$/.exec(item);
    if (range) {
      const [a, b] = [base(range[1]!), base(range[2]!)];
      if (a && b && !a[2] && !b[2] && Number(b[1]) > Number(a[1]) && Number(b[1]) - Number(a[1]) <= 30) {
        for (let n = Number(a[1]); n <= Number(b[1]); n++) out.push(String(n));
        continue;
      }
      for (const x of [a, b]) if (x) out.push(`${Number(x[1])}${x[2]}`);
      continue;
    }
    const b = base(item);
    if (b) out.push(`${Number(b[1])}${b[2]}`);
  }
  // The Constitution has 395 numbered Articles (with lettered ones in between): anything beyond is not one of them.
  return [...new Set(out)].filter((a) => Number(/^\d+/.exec(a)![0]) >= 1 && Number(/^\d+/.exec(a)![0]) <= 395);
}

/**
 * The Articles a text refers to, each with the instrument the text ties it to. `listItem`: the text is one item of
 * the report's keyword list, where "Limitation Act, Article 59" names its instrument with a comma.
 */
export function articleRefs(text: string, opts: { listItem?: boolean } = {}): ArticleRef[] {
  const out: ArticleRef[] = [];
  for (const m of text.matchAll(ARTICLES)) {
    const after = instrumentAfter(text.slice(m.index + m[0].length, m.index + m[0].length + 140));
    const instrument =
      after?.instrument ?? instrumentBefore(text.slice(Math.max(0, m.index - 160), m.index), !!opts.listItem);
    const printed = `${m[0]}${after?.text ?? ''}`.replace(/\s+/g, ' ').trim();
    for (const article of articlesOf(m[1]!)) out.push({ article, printed, instrument, index: m.index });
  }
  return out;
}

/**
 * The instrument each reference settles to. One that names its instrument keeps it. A bare one ("Article 21") takes
 * the instrument of the nearest reference to the same Article in its own paragraph (`group`) that names one; failing
 * that, the Constitution when this judgment (its text, headnote or keywords) ties that Article to the Constitution
 * more often than to anything else. Otherwise it stays unsettled (null): not linked, never guessed.
 */
export function settleArticles(
  refs: { article: string; instrument: Instrument; group: string; index: number }[],
): Instrument[] {
  const ties = new Map<string, { constitution: number; other: number }>();
  for (const r of refs) {
    if (!r.instrument) continue;
    const t = ties.get(r.article) ?? { constitution: 0, other: 0 };
    t[r.instrument]++;
    ties.set(r.article, t);
  }
  return refs.map((r) => {
    if (r.instrument) return r.instrument;
    const near = refs
      .filter((x) => x.group === r.group && x.article === r.article && x.instrument)
      .sort((a, b) => Math.abs(a.index - r.index) - Math.abs(b.index - r.index))[0];
    if (near) return near.instrument;
    const t = ties.get(r.article);
    return t && t.constitution > t.other ? 'constitution' : null;
  });
}
