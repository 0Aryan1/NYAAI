/**
 * How well the library covers each topic, without the screen: the rating, the order (weakest first), the totals per
 * subject, what a topic still needs in plain words, and how the "other names" field is read.
 */
import { topicRating, type TopicCoverageItem, type TopicRating } from '@nyaai/shared';

/** The rating is the contract's rule (`topicRating` in @nyaai/shared), the same the library home counts with. */
export type Rating = TopicRating;
export const rating = topicRating;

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
