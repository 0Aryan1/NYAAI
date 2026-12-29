/**
 * The duplicate check across the library (library plan step 6). The database finds pairs that share a file, a run of
 * paragraphs, an identifier or an Act's name; this file holds the parts that are plain logic: reading law-report
 * citations into comparable keys, matching judgments by parties and date, and choosing which copy of a pair to keep.
 * A pair is never merged here: the copy not kept is put to the library editor ("is this the same case?").
 */
import { sameParties } from './same-case.ts';

export const DUPLICATE_SIGNALS = [
  'same_file',
  'same_text',
  'same_citation',
  'same_parties_date',
  'same_parties',
  'same_act',
  'same_title_date',
  'editor',
] as const;
export type DuplicateSignal = (typeof DUPLICATE_SIGNALS)[number];

export interface JudgmentForMatch {
  id: string;
  title: string;
  /** YYYY-MM-DD */
  decidedOn: string | null;
  courtLevel: string | null;
}

/**
 * Judgments with the same parties decided on the same day by courts that do not differ. Only judgments with a date
 * are compared (a missing date is the lookup's "maybe", asked when it loads). With `only`, just pairs with that one.
 */
export function samePartiesSameDay(judgments: JudgmentForMatch[], only?: string): [string, string][] {
  const byDay = new Map<string, JudgmentForMatch[]>();
  for (const j of judgments) if (j.decidedOn) byDay.set(j.decidedOn, [...(byDay.get(j.decidedOn) ?? []), j]);
  const pairs: [string, string][] = [];
  for (const day of byDay.values())
    for (let i = 0; i < day.length; i++)
      for (let k = i + 1; k < day.length; k++) {
        const [a, b] = [day[i]!, day[k]!];
        if (only && a.id !== only && b.id !== only) continue;
        if (a.courtLevel && b.courtLevel && a.courtLevel !== b.courtLevel) continue;
        if (sameParties(a.title, b.title)) pairs.push([a.id, b.id]);
      }
  return pairs;
}

export interface WorkForKeep {
  id: string;
  status: string;
  origin: string;
  /** ISO time */
  createdAt: string;
}

const STATUS_RANK: Record<string, number> = { live: 0, provisional: 1, needs_review: 2, processing: 3 };
/** Official publishers and courts: their copy is kept over a reprint. */
const OFFICIAL = new Set(['court_site', 'escr', 'ecourts', 'india_code', 'egazette', 'legislative_dept', 'admin']);

/**
 * Which copy of a pair to keep: the live one over one not yet reviewed, an official copy over a reprint, the older
 * one (lectures may already cite it). The other is the one the editor is asked about.
 */
export function pickKeep<T extends WorkForKeep>(a: T, b: T): { keep: T; other: T } {
  const rank = (w: T) => [STATUS_RANK[w.status] ?? 9, OFFICIAL.has(w.origin) ? 0 : 1, Date.parse(w.createdAt)];
  const [ra, rb] = [rank(a), rank(b)];
  for (let i = 0; i < ra.length; i++)
    if (ra[i] !== rb[i]) return ra[i]! < rb[i]! ? { keep: a, other: b } : { keep: b, other: a };
  return a.id < b.id ? { keep: a, other: b } : { keep: b, other: a };
}

/** Plain words for the editor: why this pair was found. */
export function signalText(signal: DuplicateSignal, overlap?: number | null): string {
  switch (signal) {
    case 'same_file':
      return 'the same original file';
    case 'same_text':
      return overlap != null
        ? `${Math.round(overlap * 100)}% of the paragraphs are word for word the same`
        : 'the paragraphs are word for word the same';
    case 'same_citation':
      return 'the same law-report citation';
    case 'same_parties_date':
      return 'the same parties, decided the same day';
    case 'same_parties':
      return 'the same parties';
    case 'same_act':
      return 'the same Act and year';
    case 'same_title_date':
      return 'the same title and date';
    case 'editor':
      return 'asked earlier';
  }
}
