/**
 * How well the library covers each topic, without the screen: the rating's words, what a topic still needs, and how
 * the "other names" field is read. The order (weakest first), filters and totals are the server's.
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

/** "lis pendens, pending suit" → ['lis pendens', 'pending suit']: commas or new lines separate the names. */
export const parseAliases = (text: string): string[] => [
  ...new Set(
    text
      .split(/[,\n]/)
      .map((a) => a.trim())
      .filter((a) => a.length >= 2),
  ),
];
