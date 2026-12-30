/**
 * Who wrote which opinion: self-checks and a second reading (pure; migration 0034, decision 2026-12-30).
 *
 * The opinion reader (judgment.ts) finds where opinions begin from wording, and wording can fool it in ways no one has
 * seen yet. So its reading is checked two ways that do not depend on knowing what went wrong:
 * - `checkOpinionReading`: what any correct reading must satisfy, given the Bench (a trusted fact, printed on the
 *   report's first page): every author sits on the Bench, no judge writes two opinions, a Bench of more than one has
 *   a majority (or no single majority, said outright), no opinion is of unknown kind, no more authors than judges;
 * - `compareReadings`: a second, independent reading (the labeller, given the reporter's summary and the opening of
 *   every paragraph, never the first reading) must find the same opinions: where each begins, its author, its kind.
 * A reading that fails either is not used ("not the majority" for every paragraph) until the editor resolves it.
 */

/** One opinion as read: where it begins (1-based paragraph position), how long, its kind and author. */
export interface OpinionPart {
  first: number;
  paragraphs: number;
  kind: string;
  judge: string | null;
}

export type OpinionProblemCode =
  'no_bench' | 'author_not_on_bench' | 'same_author_twice' | 'unknown_kind' | 'no_majority' | 'more_authors_than_bench';

export interface OpinionProblem {
  code: OpinionProblemCode;
  detail: string;
}

/** The second reading's answer (the labeller's structured output). */
export interface OpinionReading {
  opinions: {
    startsAt: number;
    author: string | null;
    kind: 'majority' | 'concurring' | 'dissent' | 'separate' | 'order';
  }[];
  /** The judges wrote separately and no opinion has a majority of the Bench. */
  noSingleMajority: boolean;
  /** The reader could not tell. */
  unsure: boolean;
}

const TITLES = new Set([
  'dr',
  'mr',
  'mrs',
  'ms',
  'shri',
  'smt',
  'sri',
  'justice',
  'hon',
  'honble',
  'cji',
  'cj',
  'j',
  'jj',
  'per',
  'the',
  'chief',
  'acting',
]);

/** A name's words without titles, initials or punctuation: "Dr Dhananjaya Y Chandrachud, CJI" → [dhananjaya, chandrachud]. */
function nameWords(name: string): string[] {
  return name
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^a-z]+/g, ' ')
    .split(' ')
    .filter((w) => w.length >= 3 && !TITLES.has(w));
}

/** Edits to turn one word into the other (machine-read scans misread a letter: "Dnhananjaya"). */
function editDistance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length]![b.length]!;
}

const wordsMatch = (a: string, b: string) => a === b || (Math.min(a.length, b.length) >= 5 && editDistance(a, b) <= 1);

/**
 * The member of the Bench this name is, or null: not on the Bench, or it could be either of two members (fail safe).
 * Matches on the surname, allowing one misread letter in a long one; two members with that surname must also share
 * another word.
 */
export function benchMember(name: string, bench: string[]): string | null {
  const w = nameWords(name);
  if (!w.length) return null;
  const surname = w[w.length - 1]!;
  const bySurname = bench.filter((m) => {
    const mw = nameWords(m);
    return mw.length > 0 && wordsMatch(mw[mw.length - 1]!, surname);
  });
  if (bySurname.length === 1) return bySurname[0]!;
  if (bySurname.length === 0) return null;
  const others = w.slice(0, -1);
  const both = bySurname.filter((m) => nameWords(m).some((x) => others.some((o) => wordsMatch(x, o))));
  return both.length === 1 ? both[0]! : null;
}

/** The opinions as stored: runs of paragraphs (in order, headnotes left out) with the same kind and author. */
export function opinionParts(paras: { opinion: string | null; judge: string | null }[]): OpinionPart[] {
  const parts: OpinionPart[] = [];
  paras.forEach((p, i) => {
    const last = parts[parts.length - 1];
    const kind = p.opinion ?? 'unknown';
    if (last && last.kind === kind && last.judge === p.judge) last.paragraphs++;
    else parts.push({ first: i + 1, paragraphs: 1, kind, judge: p.judge });
  });
  return parts;
}

/** What any correct reading must satisfy, whatever fooled the reader. An empty list: nothing wrong found. */
export function checkOpinionReading(bench: string[], parts: OpinionPart[]): OpinionProblem[] {
  const problems: OpinionProblem[] = [];
  if (!bench.length)
    problems.push({ code: 'no_bench', detail: 'the Bench could not be read, so authors cannot be checked' });
  const authors = new Map<string, OpinionPart[]>();
  for (const p of parts) {
    if (p.kind === 'unknown')
      problems.push({ code: 'unknown_kind', detail: `the opinion from paragraph ${p.first} is of unknown kind` });
    if (!p.judge || !bench.length) continue;
    const m = benchMember(p.judge, bench);
    if (!m)
      problems.push({
        code: 'author_not_on_bench',
        detail: `"${p.judge}" (from paragraph ${p.first}) is not one of the Bench: ${bench.join(', ')}`,
      });
    else authors.set(m, [...(authors.get(m) ?? []), p]);
  }
  for (const [m, ps] of authors)
    if (ps.length > 1)
      problems.push({
        code: 'same_author_twice',
        detail: `${m} is read as writing ${ps.length} opinions (from paragraphs ${ps.map((p) => p.first).join(', ')})`,
      });
  if (bench.length && authors.size > bench.length)
    problems.push({
      code: 'more_authors_than_bench',
      detail: `${authors.size} authors for a Bench of ${bench.length}`,
    });
  if (
    (bench.length > 1 || parts.length > 1) &&
    !parts.some((p) => p.kind === 'majority' || p.kind === 'separate_no_majority')
  )
    problems.push({
      code: 'no_majority',
      detail: 'no opinion is read as the majority, and none says there is no majority',
    });
  return problems;
}

const KIND: Record<string, string> = {
  majority: 'majority',
  order: 'majority',
  concurring: 'concurring',
  dissent: 'dissent',
  separate: 'separate',
  separate_no_majority: 'separate',
  unknown: 'unknown',
};

/** Neighbouring parts of the same kind where the second names no other author are one opinion (the Court's order). */
function merged(parts: { first: number; kind: string; judge: string | null }[]) {
  const out: { first: number; kind: string; judge: string | null }[] = [];
  for (const p of [...parts].sort((a, b) => a.first - b.first)) {
    const kind = KIND[p.kind] ?? p.kind;
    const last = out[out.length - 1];
    if (last && last.kind === kind && (!p.judge || !last.judge || p.judge === last.judge)) {
      last.judge ??= p.judge;
      continue;
    }
    out.push({ first: p.first, kind, judge: p.judge });
  }
  return out;
}

/**
 * Where the second reading differs from the first: the number of opinions, where one begins (one paragraph either way
 * is the same: a judge's name may stand alone before the first paragraph), its kind, or its author (a missing author
 * on either side is not a difference: the Court may speak as one). An empty list: the readings agree.
 */
export function compareReadings(parts: OpinionPart[], second: OpinionReading, bench: string[]): string[] {
  if (second.unsure) return ['the second reading was not sure'];
  const a = merged(parts);
  const b = merged(second.opinions.map((o) => ({ first: o.startsAt, kind: o.kind, judge: o.author })));
  const out: string[] = [];
  if (a.length !== b.length)
    return [
      `${a.length} opinion(s) read (${a.map((x) => `${x.kind} from ${x.first}`).join('; ')}), but the second reading finds ${b.length} (${b.map((x) => `${x.kind} from ${x.first}`).join('; ')})`,
    ];
  const who = (n: string | null) => (n ? (benchMember(n, bench) ?? `not on the Bench: ${n}`) : null);
  a.forEach((x, i) => {
    const y = b[i]!;
    if (Math.abs(x.first - y.first) > 1)
      out.push(`opinion ${i + 1} begins at paragraph ${x.first}, but at ${y.first} in the second reading`);
    if (x.kind !== y.kind) out.push(`opinion ${i + 1} is read as ${x.kind}, but as ${y.kind} in the second reading`);
    const wa = who(x.judge);
    const wb = who(y.judge);
    if (wa && wb && wa !== wb) out.push(`opinion ${i + 1} is read as by ${wa}, but by ${wb} in the second reading`);
  });
  if (second.noSingleMajority !== a.some((x) => x.kind === 'separate'))
    out.push(
      second.noSingleMajority
        ? 'the second reading finds no single majority'
        : 'the first reading finds no single majority, the second finds one',
    );
  return out;
}
