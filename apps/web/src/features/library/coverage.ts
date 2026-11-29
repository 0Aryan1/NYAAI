/**
 * How well the library covers each topic, without the screen: the rating, the order (weakest first), the totals per
 * subject, what a topic still needs in plain words, and how the "other names" field is read.
 */
import type { TopicCoverageItem } from '@nyaai/shared';

/**
 * Empty: nothing teaches it. Partial: the Act's words, or cases not yet confirmed by an expert, but not both.
 * Covered: at least one key section and at least one confirmed leading case, so a lecture or a research run has both
 * the law and the leading authority.
 */
export type Rating = 'empty' | 'partial' | 'covered';

export function rating(t: Pick<TopicCoverageItem, 'keySections' | 'leadingCases'>): Rating {
  const confirmed = t.leadingCases.some((c) => c.confirmed);
  if (!t.keySections.length && !t.leadingCases.length) return 'empty';
  return t.keySections.length > 0 && confirmed ? 'covered' : 'partial';
}

export const RATING_LABEL: Record<Rating, string> = { empty: 'Empty', partial: 'Partial', covered: 'Covered' };

/** What the topic still needs, in a few words each; empty when covered. */
export function stillNeeds(t: Pick<TopicCoverageItem, 'keySections' | 'leadingCases'>): string[] {
  return [
    !t.keySections.length && 'a key section',
    !t.leadingCases.length && 'a leading case',
    t.leadingCases.length > 0 && !t.leadingCases.some((c) => c.confirmed) && 'a confirmed leading case',
  ].filter((x): x is string => !!x);
}

const ORDER: Record<Rating, number> = { empty: 0, partial: 1, covered: 2 };

/** Weakest first, then by subject and name, so the topics that most need her come to the top. */
export function weakestFirst(topics: TopicCoverageItem[]): TopicCoverageItem[] {
  return [...topics].sort(
    (a, b) => ORDER[rating(a)] - ORDER[rating(b)] || a.subject.localeCompare(b.subject) || a.name.localeCompare(b.name),
  );
}

/** The subjects topics belong to, in order. */
export const subjectsOf = (topics: TopicCoverageItem[]) => [...new Set(topics.map((t) => t.subject))].sort();

/** Topics in one subject ('all' for every one), matched by name or other names. */
export function filterTopics(topics: TopicCoverageItem[], subject: string, q: string): TopicCoverageItem[] {
  const words = q.trim().toLowerCase();
  return topics
    .filter((t) => subject === 'all' || t.subject === subject)
    .filter((t) => !words || [t.name, ...t.aliases].some((n) => n.toLowerCase().includes(words)));
}

/** How many topics of each rating, for the totals line. */
export function totals(topics: TopicCoverageItem[]): Record<Rating, number> {
  const out: Record<Rating, number> = { empty: 0, partial: 0, covered: 0 };
  for (const t of topics) out[rating(t)]++;
  return out;
}

/** "lis pendens, pending suit" → ['lis pendens', 'pending suit']: commas or new lines separate the names. */
export const parseAliases = (text: string): string[] => [
  ...new Set(
    text
      .split(/[,\n]/)
      .map((a) => a.trim())
      .filter((a) => a.length >= 2),
  ),
];
