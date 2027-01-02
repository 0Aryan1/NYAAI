/**
 * Look a cited case up on Indian Kanoon with two keys (step 19; rules in @nyaai/legal `cited-case.ts`). Searches
 * only: nothing is downloaded. The official report is found by report number in eSCR's catalogue (free); Kanoon is
 * searched first on the official decision date, then by the parties' names, at most `MAX_SEARCHES` times a case.
 */
import {
  dateSearchWords,
  escrCaseName,
  kanoonDate,
  officialByNumber,
  pickKanoonMatch,
  titleQuery,
  yearsOf,
  type EscrRecord,
  type KanoonMatch,
  type WantedCase,
} from '@nyaai/legal';
import type { Escr } from '../escr/index.ts';
import type { Kanoon, KanoonHit } from '../kanoon/index.ts';

export const MAX_SEARCHES = 3;

export interface CitedCaseFind {
  outcome: KanoonMatch | 'not_found';
  hit: KanoonHit | null;
  official: EscrRecord | null;
  searches: number;
  /** The first titles Kanoon returned when nothing matched, for a person to look at. */
  seen: string[];
}

/** The searches to try, best first: on the official decision date (any of the names' words), then by name. */
export function searchesFor(c: WantedCase, official: EscrRecord | null): string[] {
  const names = [c.name, ...(official ? [escrCaseName(official.title)] : [])];
  const out: string[] = [];
  if (official?.decidedOn) {
    const words = dateSearchWords(names);
    const d = kanoonDate(official.decidedOn);
    if (words.length) out.push(`${words.join(' ORR ')} fromdate: ${d} todate: ${d}`);
  }
  for (const n of names) out.push(titleQuery(n));
  out.push(titleQuery(c.name).replace(/^title:\s*/, ''));
  return [...new Set(out.filter((q) => q.replace(/^title:\s*/, '').trim()))];
}

export async function findCitedCase(
  c: WantedCase,
  deps: { kanoon: Kanoon; escr: Escr | null },
  /** Kanoon documents already found not to be the case (too short, other report numbers). */
  exclude: number[] = [],
): Promise<CitedCaseFind> {
  const escr = deps.escr;
  const years = c.supremeCourt && escr ? yearsOf(c) : [];
  const official = years.length
    ? officialByNumber(c, (await Promise.all(years.map((y) => escr!.candidates(y)))).flat())
    : null;
  const doctypes = c.supremeCourt ? 'supremecourt' : 'judgments';
  let searches = 0;
  let seen: string[] = [];
  let candidate: { hit: KanoonHit; match: KanoonMatch } | null = null;
  for (const q of searchesFor(c, official).slice(0, MAX_SEARCHES)) {
    searches++;
    const hits = (await deps.kanoon.search(q, { doctypes })).filter((h) => !exclude.includes(h.tid));
    if (!seen.length) seen = hits.slice(0, 3).map((h) => h.title);
    const best = pickKanoonMatch(c, official, hits);
    if (best?.match === 'confirmed') return { outcome: 'confirmed', hit: best.hit, official, searches, seen: [] };
    candidate ??= best;
    // Without an official date, no later search can confirm it: a candidate is as far as searching goes.
    if (candidate && !official?.decidedOn) break;
  }
  return candidate
    ? { outcome: candidate.match, hit: candidate.hit, official, searches, seen: [] }
    : { outcome: 'not_found', hit: null, official, searches, seen };
}
