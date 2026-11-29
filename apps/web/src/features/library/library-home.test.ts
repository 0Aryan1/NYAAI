import { describe, expect, it } from 'vitest';
import type { LibraryOverview } from '@nyaai/shared';
import { homeCards } from './library-home';

const quiet: LibraryOverview = {
  judgments: { toCheck: 0, total: 77 },
  lawTexts: { toCheck: 0, withMissingSections: 0, total: 18 },
  stillLoading: 0,
  topics: { empty: 0, partial: 0, covered: 55 },
  gaps: { waiting: 0 },
  reports: { open: 0, overdue: 0 },
  mappings: { unsigned: 0 },
};

describe('library home', () => {
  it('shows every desk as done when nothing waits', () => {
    const cards = homeCards(quiet);
    expect(cards.map((c) => c.title)).toEqual([
      'Wrong-fact reports',
      'Law texts',
      'Judgments',
      'Topics',
      'Gaps',
      'Old → new law',
    ]);
    expect(cards.every((c) => c.count === 0 && !c.urgent)).toBe(true);
    expect(cards[1]!.line).toBe('All 18 checked.');
  });

  it('puts the urgent desks first, then those with work, and says what waits', () => {
    const cards = homeCards({
      ...quiet,
      judgments: { toCheck: 75, total: 77 },
      lawTexts: { toCheck: 18, withMissingSections: 1, total: 18 },
      stillLoading: 2,
      topics: { empty: 2, partial: 53, covered: 0 },
      gaps: { waiting: 6 },
      reports: { open: 1, overdue: 0 },
    });
    expect(cards.map((c) => [c.title, c.count, c.urgent])).toEqual([
      ['Still loading', 2, true],
      ['Law texts', 18, true],
      ['Topics', 55, true],
      ['Wrong-fact reports', 1, false],
      ['Judgments', 75, false],
      ['Gaps', 6, false],
      ['Old → new law', 0, false],
    ]);
    expect(cards[1]!.line).toBe('18 of 18 to check; 1 has missing sections.');
    expect(cards[2]!.line).toMatch(/^0 covered, 53 partial, 2 empty\./);
    expect(cards[3]!.line).toBe('1 report from teachers to answer.');
  });

  it('marks overdue reports urgent', () => {
    const [first] = homeCards({ ...quiet, reports: { open: 3, overdue: 2 } });
    expect(first).toMatchObject({
      title: 'Wrong-fact reports',
      urgent: true,
      line: '3 reports from teachers to answer, 2 overdue.',
    });
  });
});
