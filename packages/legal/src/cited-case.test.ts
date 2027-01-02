import { describe, expect, it } from 'vitest';
import type { EscrRecord } from './escr.ts';
import {
  citesOneOf,
  dateSearchWords,
  kanoonDate,
  kanoonMatch,
  longEnoughFor,
  officialByNumber,
  pickKanoonMatch,
  yearsOf,
  type WantedCase,
} from './cited-case.ts';

// The cases the first search-only check on Indian Kanoon got wrong or missed (2027-01-01), as the library lists them.
const record = (title: string, citation: string, neutral: string, decidedOn: string, path: string): EscrRecord => ({
  title,
  citation,
  neutralCitation: neutral,
  decidedOn,
  path,
  year: decidedOn.slice(0, 4),
  judges: null,
  english: true,
});
const sc = 'Supreme Court of India';
const hit = (title: string, publishdate: string, docsource = sc, docsize = 100_000) => ({
  title,
  publishdate,
  docsource,
  docsize,
});

const thakur: WantedCase = {
  name: 'Ashok Kumar Thakur v. Union of India',
  year: 2007,
  ids: ['neutral:2008-insc-473', 'scc:2008-6-1', 'scr:2007-7-63', 'scr:2008-4-1'],
  supremeCourt: true,
};
const sonkarRecord = record(
  'ASHOK KUMAR SONKAR versus UNION OF INDIA AND ORS.',
  '[2007] 3 S.C.R. 95',
  '2007 INSC 206',
  '2007-02-23',
  '2007_3_95_110',
);
const thakurRecord = record(
  'ASHOK KUMAR THAKUR versus UNION OF INDIA AND ORS.',
  '[2008] 4 S.C.R. 1',
  '2008 INSC 473',
  '2008-04-10',
  '2008_4_1_120',
);

describe('finding a cited case with two keys', () => {
  it('the official report is picked by report number, never by name alone', () => {
    // Same first names, same respondent, a year apart: the name picked Sonkar; the number picks Thakur.
    expect(officialByNumber(thakur, [sonkarRecord, thakurRecord])).toBe(thakurRecord);
    expect(officialByNumber(thakur, [sonkarRecord])).toBeNull();
  });

  it('a spelling difference does not hide the official report when the number agrees', () => {
    const bobade: WantedCase = {
      name: 'Shivaji Sahabrao Bobade v. State of Maharashtra',
      year: 1973,
      ids: ['scc:1973-2-793', 'scr:1974-1-489'],
      supremeCourt: true,
    };
    const r = record(
      'SHIVAJI SAHEBRAO BOBADE & ANR versus STATE OF MAHARASHTRA',
      '[1974] 1 S.C.R. 489',
      '1973 INSC 151',
      '1973-08-21',
      '1974_1_489_500',
    );
    expect(officialByNumber(bobade, [r])).toBe(r);
  });

  it('a number shared by two different reports picks neither', () => {
    const twin = {
      ...thakurRecord,
      title: 'ASHOK KUMAR THAKUR versus STATE OF BIHAR',
      path: '2008_4_1_9',
      neutralCitation: null,
    };
    expect(officialByNumber(thakur, [thakurRecord, twin])).toBe(thakurRecord); // the one sharing more numbers
    const bare = { ...thakurRecord, neutralCitation: null };
    expect(officialByNumber(thakur, [bare, twin])).toBeNull(); // a tie: a person decides
  });

  it('of two decisions in one matter, the neutral citation picks the one cited, and the spelling may differ', () => {
    // Reports print the 2007 interim order's number beside the 2008 judgment's; the 2008 neutral citation decides.
    const interim = record(
      'ASHOK KUMAR THAKUR versus UNION OF INDIA AND OTHERS',
      '[2007] 7 S.C.R. 63',
      '2007 INSC 623',
      '2007-05-17',
      '2007_7_63_80',
    );
    const judgment = { ...thakurRecord, title: 'ASHOKA KUMAR THAKUR versus UNION OF INDIA & ORS.' };
    expect(officialByNumber(thakur, [interim])).toBeNull();
    expect(officialByNumber(thakur, [interim, judgment])).toBe(judgment);
  });

  it("a Kanoon document is confirmed only on the official report's exact date", () => {
    expect(
      kanoonMatch(
        thakur,
        thakurRecord,
        hit('Ashok Kumar Thakur vs Union Of India & Ors on 10 April, 2008', '2008-04-10'),
      ),
    ).toBe('confirmed');
    // The wrong person, a year off: the date says no.
    expect(
      kanoonMatch(
        thakur,
        thakurRecord,
        hit('Ashok Kumar Sonkar vs Union Of India & Others on 23 February, 2007', '2007-02-23'),
      ),
    ).toBeNull();
    // An unrelated case found by the words of a long name (the CPDR case, 2010): neither date nor parties.
    const cpdr: WantedCase = {
      name: 'State of W.B. v. Committee for Protection of Democratic Rights',
      year: 2010,
      ids: ['neutral:2010-insc-104', 'scc:2010-3-571', 'scr:2010-2-979'],
      supremeCourt: true,
    };
    const cpdrRecord = record(
      'STATE OF WEST BENGAL & ORS. versus THE COMMITTEE FOR PROTECTION OF DEMOCRATIC RIGHTS, WEST BENGAL & ORS.',
      '[2010] 2 S.C.R. 979',
      '2010 INSC 104',
      '2010-02-17',
      '2010_2_979_1010',
    );
    expect(
      kanoonMatch(
        cpdr,
        cpdrRecord,
        hit(
          'Dewan Daulat Rai Kapoor Etc. Etc vs New Delhi Municipal Committee & An on 20 December, 1979',
          '1979-12-20',
        ),
      ),
    ).toBeNull();
    // A High Court document never stands for a Supreme Court case.
    expect(
      kanoonMatch(
        thakur,
        thakurRecord,
        hit('Ashok Kumar Thakur vs Union Of India on 10 April, 2008', '2008-04-10', 'Delhi High Court'),
      ),
    ).toBeNull();
  });

  it('without an official report, name and year make only a candidate; an earlier order in the matter is not one', () => {
    const pai: WantedCase = {
      name: 'TMA Pai Foundation v. State of Karnataka',
      year: 2002,
      ids: ['air:2003-sc-355', 'scc:2002-8-481', 'scr:2002-supp3-587'],
      supremeCourt: true,
    };
    expect(
      kanoonMatch(pai, null, hit('Tma Pai Foundation vs State Of Karnataka on 4 November, 1993', '1993-11-04')),
    ).toBeNull();
    expect(
      kanoonMatch(
        pai,
        null,
        hit('T.M.A. Pai Foundation & Ors vs State Of Karnataka & Ors on 31 October, 2002', '2002-10-31'),
      ),
    ).toBeNull(); // "tma" is not "t.m.a.": no guess
    const mcdowell: WantedCase = {
      name: 'State of A.P. v. McDowell & Co.',
      year: 1996,
      ids: ['scc:1996-3-709'],
      supremeCourt: true,
    };
    expect(
      kanoonMatch(
        mcdowell,
        null,
        hit('State Of Andhra Pradesh And Ors.Etc vs Mcdowell & Co.And Ors.Etc on 21 March, 1996', '1996-03-21'),
      ),
    ).toBe('candidate');
  });

  it('a confirmed hit beats a candidate, and the longer document beats a short order of the same day', () => {
    const hits = [
      hit('Ashok Kumar Thakur vs Union Of India on 10 April, 2008', '2008-04-10', sc, 2_000),
      hit('Ashok Kumar Thakur vs Union Of India & Ors on 10 April, 2008', '2008-04-10', sc, 900_000),
    ];
    expect(pickKanoonMatch(thakur, thakurRecord, hits)?.hit.docsize).toBe(900_000);
  });

  it("the downloaded document must print one of the case's report numbers, in Kanoon's own style", () => {
    const ids = ['scr:1990-supp3-259', 'air:1992-sc-604'];
    expect(citesOneOf(['1992 AIR 604', '1990 SCR Supl. (3) 259', '1992 SCC Supl. (1) 335'], ids, true)).toBe(true);
    expect(citesOneOf(['1952 AIR 75', '1952 SCR 284'], ids, true)).toBe(false);
    expect(citesOneOf([], ids, true)).toBe(false);
    // The same SCR page printed for another decision of the matter: its own neutral citation says no.
    expect(citesOneOf(['[1990] SUPP. 3 S.C.R. 259', '1991 INSC 12'], [...ids, 'neutral:1990-insc-363'], true)).toBe(
      false,
    );
  });

  it('of two decisions years apart, the one the citing judgments print most is meant', () => {
    const pai: WantedCase = {
      name: 'TMA Pai Foundation v. State of Karnataka',
      year: 1993,
      ids: ['air:2003-sc-355', 'scc:2002-8-481', 'scr:1993-supp3-117', 'scr:2002-supp3-587'],
      idCites: { 'air:2003-sc-355': 9, 'scc:2002-8-481': 30, 'scr:1993-supp3-117': 2, 'scr:2002-supp3-587': 25 },
      supremeCourt: true,
    };
    expect(yearsOf(pai)[0]).toBe(2002);
    const order = record(
      'TMA PAI FOUNDATION AND ORS. versus STATE OF KARNATAKA',
      '[1993] SUPP. 3 S.C.R. 117',
      '1993 INSC 320',
      '1993-11-04',
      '1993_s3_117',
    );
    const judgment = record(
      'T.M.A. PAI FOUNDATION & ORS. versus STATE OF KARNATAKA & ORS.',
      '[2002] SUPP. 3 S.C.R. 587',
      '2002 INSC 461',
      '2002-10-31',
      '2002_s3_587',
    );
    expect(officialByNumber(pai, [order, judgment])).toBe(judgment);
  });

  it("searches a known date by any of the names' words, parties first", () => {
    expect(
      dateSearchWords([
        'TMA Pai Foundation v. State of Karnataka',
        'T.M.A. PAL FOUNDATION AND ORS. versus STATE OF KARNATAKA',
      ]),
    ).toEqual(['tma', 'karnataka', 'pai', 'foundation']);
  });

  it("a document too short for its official report's pages is not the judgment (a headnote filed on its own)", () => {
    // Bhajan Lal (2027-01-02): Kanoon's document 1033637 held only the headnote, 33,568 characters for 61 pages.
    const bhajan: WantedCase = {
      name: 'State of Haryana v. Bhajan Lal',
      year: 1990,
      ids: ['scr:1990-supp3-259'],
      supremeCourt: true,
    };
    const r = record(
      'STATE OF HARYANA AND ORS versus CH. BHAJAN LAL AND ORS',
      '[1990] SUPP. 3 S.C.R. 259',
      '1990 INSC 363',
      '1990-11-21',
      'S_1990_3_259_319',
    );
    const title = 'State Of Haryana And Ors vs Ch. Bhajan Lal And Ors on 21 November, 1990';
    expect(longEnoughFor(24_809, r)).toBe(false);
    expect(longEnoughFor(150_000, r)).toBe(true);
    expect(kanoonMatch(bhajan, r, hit(title, '1990-11-21', sc, 33_568))).toBeNull();
    expect(kanoonMatch(bhajan, r, hit(title, '1990-11-21', sc, 190_000))).toBe('confirmed');
  });

  it('on one date, a party named in full beats one common word ("Kumar")', () => {
    // 2027-01-02: Pradeep Kumar v. State of Haryana was loaded for Arnesh Kumar v. State of Bihar (same day).
    const arnesh: WantedCase = {
      name: 'Arnesh Kumar v. State of Bihar',
      year: 2014,
      ids: ['scc:2014-8-273'],
      supremeCourt: true,
    };
    const r = record(
      'ARNESH KUMAR versus STATE OF BIHAR & ANR.',
      '[2014] 8 S.C.R. 128',
      '2014 INSC 463',
      '2014-07-02',
      '2014_8_128_150',
    );
    const hits = [
      hit('Pradeep Kumar vs State Of Haryana on 2 July, 2014', '2014-07-02', sc, 40_000),
      hit('Arnesh Kumar vs State Of Bihar & Anr on 2 July, 2014', '2014-07-02', sc, 39_000),
    ];
    expect(pickKanoonMatch(arnesh, r, hits)?.hit.title).toMatch(/^Arnesh/);
  });

  it("writes dates as Kanoon's search filter reads them", () => {
    expect(kanoonDate('2010-02-17')).toBe('17-2-2010');
  });
});
