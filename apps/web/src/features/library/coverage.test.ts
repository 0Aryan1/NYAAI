import { describe, expect, it } from 'vitest';
import type { TopicCoverageItem } from '@nyaai/shared';
import { filterTopics, parseAliases, rating, stillNeeds, subjectsOf, totals, weakestFirst } from './coverage';

const section = { chunkId: null, sourceId: 's', lawText: 'Transfer of Property Act', number: '52', title: 's. 52' };
const topic = (over: Partial<TopicCoverageItem>): TopicCoverageItem => ({
  conceptId: crypto.randomUUID(),
  name: 'Lis pendens',
  subject: 'Property',
  aliases: [],
  keySections: [],
  leadingCases: [],
  ...over,
});
const caseOf = (confirmed: boolean) => ({ sourceId: 'c', title: 'A v. B', court: null, year: 2000, confirmed });

describe('topic coverage', () => {
  it('rates a topic Empty, Partial or Covered, and says what it still needs', () => {
    expect(rating(topic({}))).toBe('empty');
    expect(stillNeeds(topic({}))).toEqual(['a key section', 'a leading case']);
    expect(rating(topic({ keySections: [section] }))).toBe('partial');
    expect(rating(topic({ keySections: [section], leadingCases: [caseOf(false)] }))).toBe('partial');
    expect(stillNeeds(topic({ keySections: [section], leadingCases: [caseOf(false)] }))).toEqual([
      'a confirmed leading case',
    ]);
    expect(rating(topic({ leadingCases: [caseOf(true)] }))).toBe('partial');
    expect(rating(topic({ keySections: [section], leadingCases: [caseOf(true)] }))).toBe('covered');
    expect(stillNeeds(topic({ keySections: [section], leadingCases: [caseOf(true)] }))).toEqual([]);
  });

  it('puts the weakest first, filters by subject and by any of its names, and totals', () => {
    const covered = topic({ name: 'Charge', keySections: [section], leadingCases: [caseOf(true)] });
    const empty = topic({ name: 'Damages', subject: 'Torts' });
    const partial = topic({ name: 'Arbitral award', subject: 'ADR', aliases: ['award'], keySections: [section] });
    const all = [covered, empty, partial];
    expect(weakestFirst(all).map((t) => t.name)).toEqual(['Damages', 'Arbitral award', 'Charge']);
    expect(subjectsOf(all)).toEqual(['ADR', 'Property', 'Torts']);
    expect(filterTopics(all, 'ADR', '').map((t) => t.name)).toEqual(['Arbitral award']);
    expect(filterTopics(all, 'all', 'AWARD').map((t) => t.name)).toEqual(['Arbitral award']);
    expect(totals(all)).toEqual({ empty: 1, partial: 1, covered: 1 });
  });

  it('reads other names separated by commas or lines, without blanks or repeats', () => {
    expect(parseAliases('lis pendens, pending suit\n lis pendens ,  , a')).toEqual(['lis pendens', 'pending suit']);
  });
});
