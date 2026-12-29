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

const S = String.raw`\s*`;
const N = String.raw`(\d+)`;
const Y = String.raw`(\d{4})`;
const V = String.raw`(\d{1,2})`;

/**
 * Law-report citations in a citation line, as keys that are the same however the report is written:
 * "AIR 1984 SC 1622", "AIR1984SC1622" and (on a Supreme Court judgment) "1984 AIR 1622" are all `air/1984/sc/1622`;
 * "[1985] 1 SCR 88", "1985 SCR (1) 88" and "(1985) 1 SCR 88" are all `scr/1985/1/88`. Reports read: AIR, SCR, SCC,
 * SCALE and the Supreme Court's neutral citation (INSC). Anything else is ignored, not guessed.
 */
export function citationKeys(line: string | null | undefined, opts: { supremeCourt?: boolean } = {}): string[] {
  if (!line) return [];
  const t = line.toUpperCase().replace(/\./g, '');
  const keys = new Set<string>();
  const n = (x: string) => String(Number(x));
  const each = (re: string, key: (m: RegExpExecArray) => string) => {
    for (const m of t.matchAll(new RegExp(re, 'g'))) keys.add(key(m as RegExpExecArray));
  };
  each(String.raw`\bAIR${S}${Y}${S}([A-Z]{2,8})${S}${N}`, (m) => `air/${m[1]}/${m[2]!.toLowerCase()}/${n(m[3]!)}`);
  // "1984 AIR 1622": the court is left out; Kanoon writes Supreme Court reports this way.
  if (opts.supremeCourt) each(String.raw`\b${Y}${S}AIR${S}${N}`, (m) => `air/${m[1]}/sc/${n(m[2]!)}`);
  each(String.raw`\(${S}${Y}${S}\)${S}${V}${S}SCC${S}${N}`, (m) => `scc/${m[1]}/${n(m[2]!)}/${n(m[3]!)}`);
  each(String.raw`\[${S}${Y}${S}\]${S}${V}${S}SCR${S}${N}`, (m) => `scr/${m[1]}/${n(m[2]!)}/${n(m[3]!)}`);
  each(String.raw`\(${S}${Y}${S}\)${S}${V}${S}SCR${S}${N}`, (m) => `scr/${m[1]}/${n(m[2]!)}/${n(m[3]!)}`);
  each(String.raw`\b${Y}${S}SCR${S}\(${S}${V}${S}\)${S}${N}`, (m) => `scr/${m[1]}/${n(m[2]!)}/${n(m[3]!)}`);
  each(
    String.raw`\(?${S}${Y}${S}\)?${S}\(${S}${V}${S}\)${S}SCALE${S}${N}`,
    (m) => `scale/${m[1]}/${n(m[2]!)}/${n(m[3]!)}`,
  );
  each(String.raw`\(${S}${Y}${S}\)${S}${V}${S}SCALE${S}${N}`, (m) => `scale/${m[1]}/${n(m[2]!)}/${n(m[3]!)}`);
  each(String.raw`\b${Y}${S}INSC${S}${N}`, (m) => `insc/${m[1]}/${n(m[2]!)}`);
  return [...keys];
}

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
