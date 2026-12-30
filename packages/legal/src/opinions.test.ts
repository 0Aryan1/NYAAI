import { describe, expect, it } from 'vitest';
import { benchMember, checkOpinionReading, compareReadings, opinionParts, type OpinionPart } from './opinions.ts';

// Electoral Bonds (ADR v. Union of India, 2024 INSC 113): five judges; the Chief Justice wrote for four, Justice
// Khanna concurred. The PDF is a scan, so the Bench line reads "Dr Dnhananjaya Y Chandrachud".
const BENCH = ['Dr Dnhananjaya Y Chandrachud', 'Sanjiv Khanna', 'B R Gavai', 'J B Pardiwala', 'Manoj Misra'];

describe('benchMember', () => {
  it('finds a judge however the name is printed, allowing a misread letter in a long surname', () => {
    expect(benchMember('Dr. D.Y. Chandrachud, CJI', BENCH)).toBe(BENCH[0]);
    expect(benchMember('CHANDRACHOD', BENCH)).toBe(BENCH[0]);
    expect(benchMember('Per Sanjiv Khanna, J.', BENCH)).toBe('Sanjiv Khanna');
  });
  it('never takes a name that is not on the Bench, or one that could be either of two judges', () => {
    expect(benchMember('Francisco', BENCH)).toBeNull();
    expect(benchMember('A.N. Ray', BENCH)).toBeNull();
    expect(benchMember('Gupta', ['Hemant Gupta', 'Vineet Gupta'])).toBeNull();
    expect(benchMember('Hemant Gupta', ['Hemant Gupta', 'Vineet Gupta'])).toBe('Hemant Gupta');
  });
});

describe('checkOpinionReading', () => {
  it('catches the 2024 misreading without being told what went wrong', () => {
    // As read: the reporter's summary taken for Justice Khanna's opinion, a footnote's author for a dissenting judge.
    const read: OpinionPart[] = [
      { first: 1, paragraphs: 3, kind: 'unknown', judge: null },
      { first: 4, paragraphs: 6, kind: 'unknown', judge: 'Per Sanjiv Khanna' },
      { first: 10, paragraphs: 277, kind: 'dissent', judge: 'Francisco' },
      { first: 287, paragraphs: 21, kind: 'unknown', judge: 'Francisco' },
    ];
    const codes = checkOpinionReading(BENCH, read).map((p) => p.code);
    expect(codes).toContain('author_not_on_bench');
    expect(codes).toContain('unknown_kind');
    expect(codes).toContain('no_majority');
  });
  it('passes a reading that makes sense', () => {
    const read: OpinionPart[] = [
      { first: 1, paragraphs: 220, kind: 'majority', judge: 'D.Y. Chandrachud' },
      { first: 221, paragraphs: 80, kind: 'concurring', judge: 'Sanjiv Khanna' },
    ];
    expect(checkOpinionReading(BENCH, read)).toEqual([]);
  });
  it('catches a judge read as writing twice, and a Bench it could not read', () => {
    const twice: OpinionPart[] = [
      { first: 1, paragraphs: 5, kind: 'majority', judge: 'Manoj Misra' },
      { first: 6, paragraphs: 5, kind: 'dissent', judge: 'Misra' },
    ];
    expect(checkOpinionReading(BENCH, twice).map((p) => p.code)).toEqual(['same_author_twice']);
    expect(
      checkOpinionReading([], [{ first: 1, paragraphs: 9, kind: 'majority', judge: null }]).map((p) => p.code),
    ).toEqual(['no_bench']);
  });
});

describe('opinionParts and compareReadings', () => {
  const read = opinionParts([
    ...Array.from({ length: 4 }, () => ({ opinion: 'majority', judge: 'D.Y. Chandrachud' })),
    ...Array.from({ length: 3 }, () => ({ opinion: 'concurring', judge: 'Sanjiv Khanna' })),
    { opinion: 'majority', judge: null }, // the Court's order
  ]);
  it('turns stored paragraphs into opinions', () => {
    expect(read.map((p) => [p.first, p.paragraphs, p.kind])).toEqual([
      [1, 4, 'majority'],
      [5, 3, 'concurring'],
      [8, 1, 'majority'],
    ]);
  });
  it('agrees with a second reading that finds the same opinions (a name line one paragraph off is the same start)', () => {
    expect(
      compareReadings(
        read,
        {
          opinions: [
            { startsAt: 1, author: 'Chandrachud', kind: 'majority' },
            { startsAt: 6, author: 'Khanna', kind: 'concurring' },
            { startsAt: 8, author: null, kind: 'order' },
          ],
          noSingleMajority: false,
          unsure: false,
        },
        BENCH,
      ),
    ).toEqual([]);
  });
  it('reports every difference, and an unsure second reading', () => {
    const diff = compareReadings(
      read,
      {
        opinions: [
          { startsAt: 1, author: 'Chandrachud', kind: 'majority' },
          { startsAt: 5, author: 'Khanna', kind: 'dissent' },
          { startsAt: 8, author: null, kind: 'order' },
        ],
        noSingleMajority: false,
        unsure: false,
      },
      BENCH,
    );
    expect(diff).toEqual(['opinion 2 is read as concurring, but as dissent in the second reading']);
    expect(
      compareReadings(
        read,
        { opinions: [{ startsAt: 1, author: null, kind: 'majority' }], noSingleMajority: false, unsure: false },
        BENCH,
      ),
    ).toHaveLength(1);
    expect(compareReadings(read, { opinions: [], noSingleMajority: false, unsure: true }, BENCH)).toEqual([
      'the second reading was not sure',
    ]);
  });
});
