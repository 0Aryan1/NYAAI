import { describe, expect, it } from 'vitest';
import { citationKeys, pickKeep, samePartiesSameDay } from './duplicates.ts';

describe('law-report citations as comparable keys', () => {
  it("reads Kanoon's packed forms and the reports' own spacing as the same keys", () => {
    // The two Indian Kanoon pages of Sharad Birdhichand Sarda (1984) found in the library.
    const a = citationKeys(
      'AIR1984SC1622; (1984)86BOMLR536; 1984CRILJ1738; 1984(2)SCALE445; (1984)4SCC116; [1985]1SCR88',
      {
        supremeCourt: true,
      },
    );
    const b = citationKeys('1984 AIR 1622; 1985 SCR (1) 88', { supremeCourt: true });
    expect(a).toEqual(
      expect.arrayContaining(['air/1984/sc/1622', 'scale/1984/2/445', 'scc/1984/4/116', 'scr/1985/1/88']),
    );
    expect(b).toEqual(['air/1984/sc/1622', 'scr/1985/1/88']);
  });

  it('reads S.C.R. with dots, (year) vol SCR, SCC and the neutral citation', () => {
    expect(citationKeys('[1950] 1 S.C.R. 0088')).toEqual(['scr/1950/1/88']);
    expect(citationKeys('(2019) 4 SCR 1')).toEqual(['scr/2019/4/1']);
    expect(citationKeys('(2024) 10 SCC 1, 2024 INSC 735')).toEqual(['scc/2024/10/1', 'insc/2024/735']);
    expect(citationKeys('AIR 1990 Bom 12')).toEqual(['air/1990/bom/12']);
  });

  it('does not guess: "1984 AIR 1622" is read only on a Supreme Court judgment; unknown reports are ignored', () => {
    expect(citationKeys('1984 AIR 1622')).toEqual([]);
    expect(citationKeys('(1984) 86 BOMLR 536; 1984 CRILJ 1738')).toEqual([]);
    expect(citationKeys(null)).toEqual([]);
  });
});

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
