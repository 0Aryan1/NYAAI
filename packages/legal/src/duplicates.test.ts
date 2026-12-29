import { describe, expect, it } from 'vitest';
import { pickKeep, samePartiesSameDay } from './duplicates.ts';

describe('judgments with the same parties on the same day', () => {
  const sc = 'supreme_court';
  it('pairs spelling variants of one case, not cases of other days or courts', () => {
    const pairs = samePartiesSameDay([
      { id: 'a', title: 'Sharad Birdhi Chand Sarda v. State Of Maharashtra', decidedOn: '1984-07-17', courtLevel: sc },
      { id: 'b', title: 'Sharad Birdhichand Sarda v. State Of Maharashtra', decidedOn: '1984-07-17', courtLevel: sc },
      { id: 'c', title: 'Sharad Birdhichand Sarda v. State Of Maharashtra', decidedOn: '1985-01-02', courtLevel: sc },
      {
        id: 'd',
        title: 'Sharad Birdhichand Sarda v. State Of Maharashtra',
        decidedOn: '1984-07-17',
        courtLevel: 'high_court',
      },
      { id: 'e', title: 'Sumer Builders v. Municipal Corporation', decidedOn: '1984-07-17', courtLevel: sc },
      { id: 'f', title: 'Sharad Birdhichand Sarda v. State Of Maharashtra', decidedOn: null, courtLevel: sc },
    ]);
    expect(pairs).toEqual([['a', 'b']]);
  });

  it('with one judgment named, only its pairs', () => {
    const js = [
      { id: 'a', title: 'Vodafone International v. Union of India', decidedOn: '2020-01-01', courtLevel: null },
      { id: 'b', title: 'Vodafone International v. Union of India', decidedOn: '2020-01-01', courtLevel: null },
      { id: 'c', title: 'Vodafone International v. Union of India', decidedOn: '2020-01-01', courtLevel: null },
    ];
    expect(samePartiesSameDay(js, 'c')).toEqual([
      ['a', 'c'],
      ['b', 'c'],
    ]);
  });
});

describe('which copy of a pair is kept', () => {
  const w = (id: string, status: string, origin: string, createdAt: string) => ({ id, status, origin, createdAt });
  it('live before provisional, official before a reprint, then the older', () => {
    expect(
      pickKeep(w('k', 'provisional', 'indian_kanoon', '2026-01-01'), w('o', 'live', 'indian_kanoon', '2026-02-01')).keep
        .id,
    ).toBe('o');
    expect(
      pickKeep(w('k', 'provisional', 'indian_kanoon', '2026-01-01'), w('o', 'provisional', 'court_site', '2026-02-01'))
        .keep.id,
    ).toBe('o');
    expect(
      pickKeep(
        w('k', 'provisional', 'indian_kanoon', '2026-03-01'),
        w('o', 'provisional', 'indian_kanoon', '2026-02-01'),
      ).keep.id,
    ).toBe('o');
  });
});
