/**
 * Finding a cited case on Indian Kanoon with two keys (library plan step 19). A name alone picks the wrong document
 * (measured 2027-01-01: 4 of 47 top cases, among them an earlier order in the same matter, an unrelated case and
 * a different person with the same first names). Every case the library wants already carries its report numbers,
 * so:
 *  - the official report (eSCR) is the one whose printed report number is one of the case's (key 1) and whose title
 *    names a party of it (key 2); a name is never enough to pick it; a neutral citation must agree; of several
 *    decisions in one matter, the one sharing the most numbers, and a tie is none;
 *  - a Kanoon document is confirmed when it was decided on the official report's exact date (key 1) and names a
 *    party (key 2). Without an official report, a document whose name and year agree is only a candidate: it is
 *    loaded only if its own report numbers (Kanoon's "Equivalent citations", read on download) share one with the
 *    case (`citesOneOf`), and never otherwise.
 */
import type { EscrRecord } from './escr.ts';
import { escrCaseName, escrPages } from './escr.ts';
import { caseMatches, casePartyWords, PARTY_NOISE, partyNamedIn, type CaseHit } from './gaps.ts';
import { parseCitations } from './identifiers.ts';
import { sameParties } from './same-case.ts';

export interface WantedCase {
  /** The name reports print for it ("State of Haryana v. Bhajan Lal"). */
  name: string;
  /** The earliest year among its report numbers (a report can come a year after the decision). */
  year: number | null;
  /** Its report numbers as keys ("scr:1990-supp3-259", "neutral:1990-insc-363"). */
  ids: string[];
  /** How many judgments print each number: of two decisions in one matter, the one cited more is meant. */
  idCites?: Record<string, number>;
  supremeCourt: boolean;
}

/** A printed citation line as report-number keys, the form `WantedCase.ids` uses. */
export function reportKeys(line: string | null | undefined, supremeCourt: boolean): string[] {
  return parseCitations(line, { supremeCourt }).map((i) => `${i.scheme}:${i.normalized}`);
}

/** Distinctive words of a name: `min` letters or more (4 to compare names), not a generic party word ("state"). */
const distinctive = (name: string, min = 4) =>
  new Set(
    (name.toLowerCase().match(new RegExp(`[a-z]{${min},}`, 'g')) ?? []).filter(
      (w) => !PARTY_NOISE.has(w) && !GENERIC.has(w),
    ),
  );
const GENERIC = new Set(['others', 'anr', 'ors', 'versus', 'through', 'government', 'govt', 'with', 'etc']);

/**
 * Two names for one case: the same parties, a distinctive party word of one in the other, or any distinctive word
 * in both (spellings differ: "Sahabrao" and "Sahebrao" Bobade, "Ashok" and "Ashoka" Kumar Thakur). Loose on purpose:
 * it is only ever used beside a report number or an exact date, never as the only key.
 */
export function namesAgree(a: string, b: string): boolean {
  if (sameParties(a, b) || partyNamedIn(a, b) || partyNamedIn(b, a)) return true;
  const other = distinctive(b);
  return [...distinctive(a)].some((w) => other.has(w));
}

/**
 * Words to find a case by on one known date: each name's party words, then its other distinctive words, the cited
 * name first; at most four. Searched as alternatives (Kanoon's ORR): a spelling of one ("TMA" for "T.M.A.") must not
 * hide the others, and the date and the two-key check do the narrowing.
 */
export function dateSearchWords(names: string[]): string[] {
  // The cited name first (the catalogue misspells some: "T.M.A. PAL" for Pai), each name's parties before its rest.
  const words = names.flatMap((n) => [...casePartyWords(n).filter((w): w is string => !!w), ...distinctive(n, 3)]);
  return [...new Set(words)].slice(0, 4);
}

/** Neutral citations ("2008 INSC 473") number each decision once: when both sides print one, they must share it. */
function neutralAgrees(keys: string[], ids: Set<string>): boolean {
  const mine = keys.filter((k) => k.startsWith('neutral:'));
  const wanted = [...ids].filter((k) => k.startsWith('neutral:'));
  return !mine.length || !wanted.length || mine.some((k) => ids.has(k));
}

/**
 * The official report of the case: its report number is one of the case's, its neutral citation does not contradict
 * theirs, and its title names a party. A matter can have several decisions (an interim order, then the judgment)
 * whose numbers reports print together: the record whose numbers the citing judgments print most wins, and a tie is
 * none (a person decides), never a guess.
 */
export function officialByNumber(c: WantedCase, records: EscrRecord[]): EscrRecord | null {
  const ids = new Set(c.ids);
  const scored = new Map<string, { r: EscrRecord; shared: number }>();
  for (const r of records) {
    if (!r.english || scored.has(r.path)) continue;
    const keys = reportKeys([r.citation, r.neutralCitation].filter(Boolean).join('; '), true);
    const shared = keys.filter((k) => ids.has(k)).reduce((n, k) => n + (c.idCites?.[k] ?? 1), 0);
    if (shared && neutralAgrees(keys, ids) && namesAgree(c.name, escrCaseName(r.title)))
      scored.set(r.path, { r, shared });
  }
  const [first, second] = [...scored.values()].sort((a, b) => b.shared - a.shared);
  return first && (!second || first.shared > second.shared) ? first.r : null;
}

/**
 * The least text a full judgment has for each page of its official report. Measured 2027-01-02: the library's
 * judgments have 1,431 characters a page at the 2nd percentile (median 1,999); a Kanoon document holding only the
 * report's headnote had 407 (Bhajan Lal: 24,809 characters for 61 pages). Below this, a document is a headnote or a
 * short order in the matter, not the judgment.
 */
export const MIN_CHARS_PER_OFFICIAL_PAGE = 700;

/** Whether a text is long enough to be the whole judgment of this official report. */
export function longEnoughFor(chars: number, official: Pick<EscrRecord, 'path'>): boolean {
  return chars >= escrPages(official.path) * MIN_CHARS_PER_OFFICIAL_PAGE;
}

export type KanoonMatch = 'confirmed' | 'candidate';

/**
 * Whether a Kanoon search hit is the case: 'confirmed' (the official report's exact decision date and a party named,
 * and long enough for the report's pages),
 * 'candidate' (no official date to check: both parties and the year within one, to be confirmed by its own report
 * numbers on download), or null.
 */
export function kanoonMatch(c: WantedCase, official: EscrRecord | null, hit: CaseHit): KanoonMatch | null {
  if (c.supremeCourt && !/supreme court of india/i.test(hit.docsource ?? '')) return null;
  // Too short for its official report: the headnote filed as its own document, or an order in the matter.
  if (official && typeof hit.docsize === 'number' && !longEnoughFor(hit.docsize, official)) return null;
  if (official?.decidedOn) {
    const names = namesAgree(c.name, hit.title) || namesAgree(escrCaseName(official.title), hit.title);
    return hit.publishdate === official.decidedOn && names ? 'confirmed' : null;
  }
  const year = Number(hit.publishdate?.slice(0, 4));
  const want = yearsOf(c)[0] ?? c.year;
  const close = !want || (Number.isFinite(year) && Math.abs(year - want) <= 1);
  return close && caseMatches(c.name, hit.title) ? 'candidate' : null;
}

/** A party of the case named in the title (its distinctive word), not just some word in common. */
function strictName(c: WantedCase, official: EscrRecord | null, title: string): boolean {
  const names = [c.name, ...(official ? [escrCaseName(official.title)] : [])];
  return names.some((n) => sameParties(n, title) || partyNamedIn(n, title));
}

/** The best hit: a confirmed one first (the longer document: a later order in the same matter is short). */
export function pickKanoonMatch<T extends CaseHit>(
  c: WantedCase,
  official: EscrRecord | null,
  hits: T[],
): { hit: T; match: KanoonMatch } | null {
  const rated = hits
    .map((hit, i) => ({ hit, i, match: kanoonMatch(c, official, hit) }))
    .filter((x): x is { hit: T; i: number; match: KanoonMatch } => x.match !== null)
    .sort(
      (a, b) =>
        (a.match === 'confirmed' ? 0 : 1) - (b.match === 'confirmed' ? 0 : 1) ||
        // A party named in full beats one shared word: "Kumar" or "Singh" is in many names decided the same day.
        (strictName(c, official, a.hit.title) ? 0 : 1) - (strictName(c, official, b.hit.title) ? 0 : 1) ||
        (b.hit.docsize ?? 0) - (a.hit.docsize ?? 0) ||
        a.i - b.i,
    );
  return rated[0] ? { hit: rated[0].hit, match: rated[0].match } : null;
}

/** The downloaded document is the case: one of its own report numbers is one of the case's, and its neutral
 * citation does not contradict theirs. */
export function citesOneOf(citations: string[], ids: string[], supremeCourt: boolean): boolean {
  const want = new Set(ids);
  const keys = reportKeys(citations.join('; '), supremeCourt);
  return keys.some((k) => want.has(k)) && neutralAgrees(keys, want);
}

/**
 * The years to look the official report up in: every year its numbers name, the most cited first (a matter's
 * decisions can be years apart: TMA Pai 1993 and 2002). At most three.
 */
export function yearsOf(c: WantedCase): number[] {
  const weight = new Map<number, number>();
  for (const id of c.ids) {
    const y = Number(/[:-](\d{4})-/.exec(id)?.[1]);
    if (y > 1800) weight.set(y, (weight.get(y) ?? 0) + (c.idCites?.[id] ?? 1));
  }
  return [...weight]
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .slice(0, 3)
    .map(([y]) => y);
}

/** A date for Kanoon's search filter: "2010-02-17" → "17-2-2010". */
export function kanoonDate(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${Number(d)}-${Number(m)}-${y}`;
}
