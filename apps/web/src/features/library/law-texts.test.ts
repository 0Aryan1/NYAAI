import { describe, expect, it } from 'vitest';
import type { LawTextItem } from '@nyaai/shared';
import {
  checkQuestion,
  filterLawTexts,
  lawCounts,
  lawOriginLabel,
  lawStillToDo,
  missingText,
  sectionRuns,
} from './law-texts';

const item = (over: Partial<LawTextItem>): LawTextItem => ({
  id: crypto.randomUUID(),
  type: 'act',
  title: 'The Hindu Succession Act, 1956',
  actName: 'Hindu Succession Act',
  actYear: 1956,
  origin: 'india_code',
  status: 'live',
  sections: 31,
  missingSections: [],
  checked: true,
  loadedByLookup: false,
  fetchedAt: null,
  note: null,
  ...over,
});

describe('law texts for the library editor', () => {
  it('puts missing section numbers in runs', () => {
    expect(sectionRuns([14, 7, 8, 9, 10, 11, 12, 13])).toBe('7–14');
    expect(sectionRuns([3, 4, 9, 20, 21, 22])).toBe('3, 4, 9, 20–22');
    expect(missingText([9])).toBe('Section 9 is missing');
    expect(missingText([7, 8, 9, 10, 11, 12, 13, 14])).toBe('8 sections are missing: 7–14');
    expect(missingText([])).toBe('');
  });

  it('says what is still to do, and nothing for a removed text', () => {
    expect(lawStillToDo(item({ status: 'provisional', checked: false, missingSections: [7, 8] }))).toEqual([
      'approval',
      '2 missing',
    ]);
    expect(lawStillToDo(item({ status: 'live', checked: false }))).toEqual(['sample it']);
    expect(lawStillToDo(item({ status: 'processing', checked: false }))).toEqual(['still loading']);
    expect(lawStillToDo(item({}))).toEqual([]);
    expect(lawStillToDo(item({ status: 'retired', missingSections: [3] }))).toEqual([]);
  });

  it('filters into To check, Done and Removed, by name too, and counts each', () => {
    const todo = item({ status: 'provisional', checked: false, title: 'The Sale of Goods Act, 1930' });
    const missing = item({ missingSections: [7] });
    const done = item({ title: 'The Indian Contract Act, 1872', actName: 'Indian Contract Act' });
    const removed = item({ status: 'retired', checked: false });
    const all = [todo, missing, done, removed];
    expect(filterLawTexts(all, 'todo', '')).toEqual([todo, missing]);
    expect(filterLawTexts(all, 'done', '')).toEqual([done]);
    expect(filterLawTexts(all, 'removed', '')).toEqual([removed]);
    expect(filterLawTexts(all, 'todo', 'sale of')).toEqual([todo]);
    expect(lawCounts(all)).toEqual({ todo: 2, done: 1, removed: 1 });
  });

  it('names where a text came from, and whether a lookup chose it', () => {
    expect(lawOriginLabel({ origin: 'india_code', loadedByLookup: true })).toBe('India Code, found by a gap lookup');
    expect(lawOriginLabel({ origin: 'egazette', loadedByLookup: false })).toBe('e-Gazette');
  });

  it('asks to approve a lookup-loaded text, to sample an official one, and nothing once done', () => {
    expect(checkQuestion(item({ status: 'provisional', checked: false }))?.action).toBe('approve');
    expect(checkQuestion(item({ status: 'provisional', missingSections: [7] }))?.body).toMatch(/missing sections/);
    expect(checkQuestion(item({ status: 'live', checked: false }))?.action).toBe('sampled');
    expect(checkQuestion(item({}))).toBeNull();
  });
});
