import { describe, expect, it } from 'vitest';
import type { TopicCoverageItem } from '@nyaai/shared';
import { parseAliases, rating, stillNeeds } from './coverage';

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

  it('reads other names separated by commas or lines, without blanks or repeats', () => {
    expect(parseAliases('lis pendens, pending suit\n lis pendens ,  , a')).toEqual(['lis pendens', 'pending suit']);
  });
});
