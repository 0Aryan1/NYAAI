import { describe, expect, it } from 'vitest';
import { checkEscrRecord, escrTitle, readEscrFront, type EscrRecord } from './escr.ts';

// First-page lines as the PDF reader returns them (real e-SCR files, 2024, 2019, a 2017 scan, a 2005 scan).
const KMC_2024 = [
  '* Author',
  '[2024] 5 S.C.R. 831 : 2024 INSC 435',
  'Kolkata Municipal Corporation & Anr.',
  'v.',
  'Bimal Kumar Shah & Ors.',
  '(Civil Appeal No. 6466 of 2024)',
  '16 May 2024',
  '[Pamidighantam Sri Narasimha* and Aravind Kumar, JJ.]',
  'Issue for Consideration',
  'State Municipal Corporation having claimed to have acquired the',
  'Headnotes',
  'Held: on 1 January 2020 the Corporation … [2019] 3 S.C.R. 1 … 2019 INSC 99',
];
const PERKINS_2019 = [
  'A',
  'B',
  'C',
  '275',
  'PERKINS EASTMAN ARCHITECTS DPC & ANR.',
  'v.',
  'HSCC (INDIA) LTD.',
  '(Arbitration Application No. 32 of 2019)',
  'NOVEMBER 26, 2019',
  '[UDAY UMESH LALIT AND INDU MALHOTRA, JJ.]',
  'Arbitration and Conciliation Act, 1996 :',
];
const TRF_2017_SCAN = [
  '[2017] 7 S.C.R. 409',
  'TRFLTD.',
  'v.',
  'ENERGO ENGINEERING PROJECTS LTD.',
  '(Civil Appeal No. 5306 of2017)',
  'JULY 03,2017',
  '(DIPAK MISRA, A. M. KHANWILKAR AND',
  'MOHAN M. SHANTANAGOUDAR, JJ.I',
  'Arbitration and Conciliation Act, 1996-s.12(5)-Appointment',
];
const SHANTI_2005_SCAN = [
  '_A SHANTI PRASAD DEVI AND ANR.',
  "' ",
  'v.',
  '-sHANKAR MAHTO AND',
  'ORS.',
  'JULY',
  '11,',
  '2005',
];

const record = (r: Partial<EscrRecord>): EscrRecord => ({
  title: 'X versus Y',
  citation: null,
  neutralCitation: null,
  decidedOn: null,
  path: '2024_5_831_858',
  year: '2024',
  judges: null,
  english: true,
  ...r,
});

describe('readEscrFront (library plan step 13)', () => {
  it('reads the citations and date of a modern report, not those in its headnotes', () => {
    expect(readEscrFront(KMC_2024)).toEqual({
      scr: '[2024] 5 S.C.R. 831',
      neutral: '2024 INSC 435',
      firstPage: null,
      decidedOn: '2024-05-16',
    });
  });
  it('reads the page number and date of an older typeset report', () => {
    expect(readEscrFront(PERKINS_2019)).toEqual({
      scr: null,
      neutral: null,
      firstPage: 275,
      decidedOn: '2019-11-26',
    });
  });
  it('reads what a scan prints clearly, and nothing it does not', () => {
    expect(readEscrFront(TRF_2017_SCAN)).toMatchObject({ scr: '[2017] 7 S.C.R. 409', decidedOn: '2017-07-03' });
    // The date survives being broken over three lines; the scan prints no citation.
    expect(readEscrFront(SHANTI_2005_SCAN)).toEqual({
      scr: null,
      neutral: null,
      firstPage: null,
      decidedOn: '2005-07-11',
    });
  });
  it('reads a supplementary volume', () => {
    expect(readEscrFront(['[2005] Supp. 1 S.C.R. 418']).scr).toBe('[2005] SUPP. 1 S.C.R. 418');
  });
});

describe('checkEscrRecord', () => {
  const kmc = record({ citation: '[2024] 5 S.C.R. 831', neutralCitation: '2024 INSC 4354', decidedOn: '2024-05-16' });

  it("uses a typeset PDF's citation where the catalogue is wrong, and reports it", () => {
    const r = checkEscrRecord(kmc, readEscrFront(KMC_2024), false);
    expect(r.citation).toBe('[2024] 5 S.C.R. 831; 2024 INSC 435');
    expect(r.decidedOn).toBe('2024-05-16');
    expect(r.disagreements).toEqual([
      { field: 'neutral_citation', catalogue: '2024 INSC 4354', document: '2024 INSC 435', used: 'document' },
    ]);
  });
  it("keeps the catalogue's value against a scan (a digit may be misread), and still reports it", () => {
    const r = checkEscrRecord(kmc, readEscrFront(KMC_2024), true);
    expect(r.citation).toBe('[2024] 5 S.C.R. 831; 2024 INSC 4354');
    expect(r.disagreements[0]).toMatchObject({ field: 'neutral_citation', used: 'catalogue' });
  });
  it('agrees when the two print the same citation differently, and fills what the catalogue lacks', () => {
    const r = checkEscrRecord(
      record({ citation: '[2024]5 SCR 831', neutralCitation: null, decidedOn: '2024-05-16' }),
      readEscrFront(KMC_2024),
      false,
    );
    expect(r.disagreements).toEqual([]);
    expect(r.citation).toBe('[2024] 5 S.C.R. 831; 2024 INSC 435');
  });
  it("checks an older report's page number and date", () => {
    const front = readEscrFront(PERKINS_2019);
    const ok = record({ citation: '[2019] 17 S.C.R. 275', neutralCitation: '2019 INSC 1285', decidedOn: '2019-11-26' });
    expect(checkEscrRecord(ok, front, false)).toEqual({
      citation: '[2019] 17 S.C.R. 275; 2019 INSC 1285',
      decidedOn: '2019-11-26',
      disagreements: [],
    });
    const off = { ...ok, citation: '[2019] 17 S.C.R. 257', decidedOn: '2019-11-25' };
    expect(checkEscrRecord(off, front, false).disagreements).toEqual([
      { field: 'scr_citation', catalogue: '[2019] 17 S.C.R. 257', document: 'first page 275', used: 'catalogue' },
      { field: 'decided_on', catalogue: '2019-11-25', document: '2019-11-26', used: 'document' },
    ]);
  });
});

describe('escrTitle', () => {
  it('turns the catalogue capitals into a case name', () => {
    expect(escrTitle('KOLKATA MUNICIPAL CORPORATION & ANR. versus BIMAL KUMAR SHAH & ORS')).toBe(
      'Kolkata Municipal Corporation & Anr. v. Bimal Kumar Shah & Ors',
    );
    expect(escrTitle('M/S BGS SGS SOMA JV versus NHPC LTD.')).toBe('M/S BGS SGS Soma JV v. NHPC Ltd.');
    expect(escrTitle('STATE BANK OF INDIA versus D.Y. PATIL')).toBe('State Bank of India v. D.Y. Patil');
    expect(escrTitle('MAHANADI COALFIELDS LTD. versus BRAJRAJNAGAR COAL MINES WORKERS’ UNION')).toBe(
      'Mahanadi Coalfields Ltd. v. Brajrajnagar Coal Mines Workers’ Union',
    );
    expect(escrTitle('Already Cased v. Fine')).toBe('Already Cased v. Fine');
  });
});
