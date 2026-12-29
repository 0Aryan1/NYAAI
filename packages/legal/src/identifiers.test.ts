import { describe, expect, it } from 'vitest';
import {
  actNumberIdentifier,
  parseCitations,
  unitKeys,
  urlIdentifiers,
  workKey,
  type Identifier,
  type UnitForKey,
} from './identifiers.ts';

const keys = (ids: Identifier[]) => ids.map((i) => `${i.scheme}:${i.normalized}`);

describe('citations in one standard form', () => {
  it("reads Kanoon's packed forms and the reports' own spacing the same way (Sharad Birdhichand Sarda, 1984)", () => {
    const a = parseCitations(
      'AIR1984SC1622; (1984)86BOMLR536; 1984CRILJ1738; 1984(2)SCALE445; (1984)4SCC116; [1985]1SCR88',
      { supremeCourt: true },
    );
    const b = parseCitations('1984 AIR 1622; 1985 SCR (1) 88', { supremeCourt: true });
    expect(keys(a)).toEqual(['air:1984-sc-1622', 'other_report:scale-1984-2-445', 'scc:1984-4-116', 'scr:1985-1-88']);
    expect(keys(b)).toEqual(['air:1984-sc-1622', 'scr:1985-1-88']);
    expect(b[1]).toEqual({ scheme: 'scr', value: '1985 SCR (1) 88', normalized: '1985-1-88' });
  });

  it('reads a long Kanoon line: supplementary volumes, "SUPREME COURT", year (volume) forms; skips other series', () => {
    const line =
      '1994 AIR 860; 1994 SCC SUPL. (1) 644; AIR 1994 SUPREME COURT 860; 1994 AIR SCW 252; 1993 ( ) JT (SUPP) 211; ' +
      '1994 (1) SCC(SUPP) 644; (1994) 1 COMLJ 58; 1994 SCC (SUPP) 1 644; [1993] SUPP. 3 S.C.R. 22; 1993 INSC 342';
    expect(keys(parseCitations(line, { supremeCourt: true }))).toEqual([
      'air:1994-sc-860',
      'scc:1994-supp1-644',
      'scr:1993-supp3-22',
      'neutral:1993-insc-342',
    ]);
    expect(keys(parseCitations('1988 SCR SUPL. (3) 826; [1988] SUPP. 3 S.C.R. 826'))).toEqual(['scr:1988-supp3-826']);
    expect(keys(parseCitations('2000 (4) SCC 326; 1972 2 SCC 200; (2000) 4 JT 177 (SC); (2000) 3 SCALE 10'))).toEqual([
      'scc:2000-4-326',
      'scc:1972-2-200',
      'other_report:jt-2000-4-177',
      'other_report:scale-2000-3-10',
    ]);
    expect(keys(parseCitations('AIR 2015 SC (CIV) 655; AIR 2015 SUPREME COURT 620; (2005) 1 SCC (Cri) 100'))).toEqual([
      'air:2015-sc-620',
    ]);
  });

  it('reads the official report line, a High Court AIR and a bare SCR year', () => {
    expect(parseCitations('[2019] 17 S.C.R. 275; 2019 INSC 1285')).toEqual([
      { scheme: 'scr', value: '[2019] 17 S.C.R. 275', normalized: '2019-17-275' },
      { scheme: 'neutral', value: '2019 INSC 1285', normalized: '2019-insc-1285' },
    ]);
    expect(keys(parseCitations('AIR 1990 Bom 12, [1950] S.C.R. 0088'))).toEqual(['air:1990-bom-12', 'scr:1950-0-88']);
  });

  it('does not guess: "1984 AIR 1622" only on a Supreme Court judgment; unknown reports and empty lines give nothing', () => {
    expect(parseCitations('1984 AIR 1622')).toEqual([]);
    expect(parseCitations('(1984) 86 BOMLR 536; 1984 CRILJ 1738')).toEqual([]);
    expect(parseCitations(null)).toEqual([]);
  });

  it('reads identifiers from links and Act numbers', () => {
    expect(urlIdentifiers('https://indiankanoon.org/doc/13149785/')).toEqual([
      { scheme: 'kanoon_tid', value: '13149785', normalized: '13149785' },
    ]);
    expect(
      urlIdentifiers(
        'https://indian-supreme-court-judgments.s3.amazonaws.com/data/pdf/year=2005/english/S_2005_1_418_425_EN.pdf',
      ),
    ).toEqual([{ scheme: 'escr_path', value: 'S_2005_1_418_425', normalized: 's_2005_1_418_425' }]);
    expect(urlIdentifiers('https://indiacode.gov.in/server/api/core/bitstreams/x/content')).toEqual([]);
    expect(actNumberIdentifier('4', 2016)).toEqual({
      scheme: 'act_no',
      value: 'Act No. 4 of 2016',
      normalized: '2016-4',
    });
    expect(actNumberIdentifier(null, 2016)).toBeNull();
  });
});

describe('work keys', () => {
  const sc = (line: string) => parseCitations(line, { supremeCourt: true });
  it('Supreme Court: the neutral citation first, then SCR, SCC, AIR; never another series', () => {
    expect(
      workKey({ type: 'judgment', courtLevel: 'supreme_court', identifiers: sc('[1985] 1 S.C.R. 88; 1984 INSC 121') })
        ?.key,
    ).toBe('in/sc/1984-insc-121');
    expect(
      workKey({ type: 'judgment', courtLevel: 'supreme_court', identifiers: sc('AIR 1973 SC 569; [1973] 1 SCR 139') })
        ?.key,
    ).toBe('in/sc/scr/1973-1-139');
    expect(
      workKey({
        type: 'judgment',
        courtLevel: 'supreme_court',
        identifiers: sc('2015 (3) SCC 49; (2014) 13 SCALE 226'),
      })?.key,
    ).toBe('in/sc/scc/2015-3-49');
    expect(
      workKey({ type: 'judgment', courtLevel: 'supreme_court', identifiers: sc('(2014) 13 SCALE 226') }),
    ).toBeNull();
  });

  it('a High Court judgment needs its CNR; an Act its number; the Constitution is one work', () => {
    expect(workKey({ type: 'judgment', courtLevel: 'high_court', identifiers: sc('AIR 1990 Bom 12') })).toBeNull();
    const act = actNumberIdentifier(18, 2013)!;
    expect(workKey({ type: 'act', courtLevel: null, identifiers: [act] })).toEqual({
      key: 'in/act/2013-18',
      from: act,
    });
    expect(workKey({ type: 'act', courtLevel: null, identifiers: [] })).toBeNull();
    expect(workKey({ type: 'constitution', courtLevel: null, identifiers: [] })?.key).toBe('in/constitution');
    expect(
      workKey({ type: 'law_commission_report', courtLevel: null, identifiers: [], details: { reportNo: 223 } })?.key,
    ).toBe('in/lci/223');
  });
});

describe('unit keys', () => {
  const u = (id: string, seq: number, over: Partial<UnitForKey>): UnitForKey => ({
    id,
    seq,
    kind: 'paragraph',
    parentId: null,
    section: null,
    article: null,
    paraNo: null,
    opinion: null,
    judge: null,
    header: null,
    ...over,
  });

  it('Act sections and sub-sections; Constitution Articles and clauses', () => {
    const act = unitKeys('in/act/1908-5', 'act', [
      u('s', 1, { kind: 'section', section: '60', header: 'CPC › s. 60 Property liable to attachment' }),
      u('c', 2, { kind: 'subsection', section: '60', parentId: 's', header: 'CPC › s. 60 Property … › sub-s. (2)' }),
      u('t', 3, { kind: 'section', section: '80B' }),
    ]);
    expect([...act.values()]).toEqual(['in/act/1908-5/s/60', 'in/act/1908-5/s/60/ss/2', 'in/act/1908-5/s/80b']);
    const con = unitKeys('in/constitution', 'constitution', [
      u('a', 1, { kind: 'article', article: '366' }),
      u('b', 2, { kind: 'subsection', article: '366', parentId: 'a', header: 'Constitution › Art. 366 … › cl. (29A)' }),
    ]);
    expect([...con.values()]).toEqual(['in/constitution/art/366', 'in/constitution/art/366/cl/29a']);
  });

  it('judgment paragraphs; a dissent on its own branch; repeats numbered in reading order; headnotes', () => {
    const k = unitKeys('in/sc/1984-insc-121', 'judgment', [
      u('h', 1, { kind: 'headnote' }),
      u('p1', 2, { paraNo: '1', opinion: 'majority' }),
      u('p27', 3, { paraNo: '27', opinion: 'majority' }),
      u('c1', 4, { paraNo: '27 (cont.)', opinion: 'majority' }),
      u('c2', 5, { paraNo: '27 (cont.)', opinion: 'majority' }),
      u('d1', 6, { paraNo: '1', opinion: 'dissent', judge: 'A. Varadarajan' }),
      u('x', 7, { kind: 'paragraph_block' }),
    ]);
    expect([...k.values()].map((x) => x.replace('in/sc/1984-insc-121', ''))).toEqual([
      '/hn/1',
      '/p/1',
      '/p/27',
      '/p/27-cont',
      '/p/27-cont~2',
      '/op/dissent-varadarajan/p/1',
      '/u/7',
    ]);
  });
});
