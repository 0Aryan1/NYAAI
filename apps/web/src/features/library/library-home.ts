/**
 * The library home without the screen: one card per desk, with what is waiting there in plain words, the most urgent
 * first. A desk with nothing waiting still shows, marked done, so she sees the whole library at a glance.
 */
import type { LibraryOverview } from '@nyaai/shared';

export interface HomeCard {
  to: string;
  title: string;
  /** The number she acts on (0 when nothing is waiting). */
  count: number;
  /** What the number means, and anything else worth knowing on that desk. */
  line: string;
  /** Urgent: something is wrong or overdue (missing sections, overdue reports, a stuck load, an empty topic). */
  urgent: boolean;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function homeCards(o: LibraryOverview): HomeCard[] {
  const topicsToWork = o.topics.empty + o.topics.partial;
  const cards: HomeCard[] = [
    {
      to: '/library/reports',
      title: 'Wrong-fact reports',
      count: o.reports.open,
      line: o.reports.open
        ? `${plural(o.reports.open, 'report', 'reports')} from teachers to answer${o.reports.overdue ? `, ${o.reports.overdue} overdue` : ''}.`
        : 'No reports waiting.',
      urgent: o.reports.overdue > 0,
    },
    {
      to: '/library/law-texts',
      title: 'Law texts',
      count: o.lawTexts.toCheck,
      line: o.lawTexts.toCheck
        ? `${o.lawTexts.toCheck} of ${o.lawTexts.total} to check${o.lawTexts.withMissingSections ? `; ${plural(o.lawTexts.withMissingSections, 'has', 'have')} missing sections` : ''}.`
        : `All ${o.lawTexts.total} checked.`,
      urgent: o.lawTexts.withMissingSections > 0,
    },
    {
      to: '/library/judgments',
      title: 'Judgments',
      count: o.judgments.toCheck,
      line: o.judgments.toCheck
        ? `${o.judgments.toCheck} of ${o.judgments.total} to check: labels, case status or approval.`
        : `All ${o.judgments.total} checked.`,
      urgent: false,
    },
    {
      to: '/library/topics',
      title: 'Topics',
      count: topicsToWork,
      line: topicsToWork
        ? `${o.topics.covered} covered, ${o.topics.partial} partial, ${o.topics.empty} empty. Partial and empty topics need a key section or a confirmed leading case.`
        : `All ${o.topics.covered} topics covered.`,
      urgent: o.topics.empty > 0,
    },
    {
      to: '/library/gaps',
      title: 'Gaps',
      count: o.gaps.waiting,
      line: o.gaps.waiting
        ? `${plural(o.gaps.waiting, 'question', 'questions')} the library could not answer well.`
        : 'No questions waiting.',
      urgent: false,
    },
    {
      to: '/library/mappings',
      title: 'Old → new law',
      count: o.mappings.unsigned,
      line: o.mappings.unsigned
        ? `${plural(o.mappings.unsigned, 'row', 'rows')} not signed, so not used yet.`
        : 'Every row is signed.',
      urgent: false,
    },
  ];
  if (o.stillLoading)
    cards.unshift({
      to: '/library/judgments',
      title: 'Still loading',
      count: o.stillLoading,
      line: `${plural(o.stillLoading, 'source is', 'sources are')} still loading and not yet found by teachers. One that has said so for long stopped half-way: open it and finish it again.`,
      urgent: true,
    });
  // Urgent first, then those with something waiting, keeping the order above within each.
  return cards
    .map((c, i) => ({ c, i }))
    .sort(
      (a, b) => Number(b.c.urgent) - Number(a.c.urgent) || Number(b.c.count > 0) - Number(a.c.count > 0) || a.i - b.i,
    )
    .map(({ c }) => c);
}
