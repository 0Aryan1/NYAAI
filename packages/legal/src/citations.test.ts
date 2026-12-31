import { describe, expect, it } from 'vitest';
import { articleRefs, oneCase, readFrontMatter, settleArticles } from './citations.ts';
import { partyNamedIn } from './gaps.ts';
import { findCitations, parseCitations, type Identifier } from './identifiers.ts';
import { headLinesOf, pdfToJudgment, runningHeadKeys, type PdfLine, type PdfLines } from './pdf-judgment.ts';

const keys = (ids: Identifier[]) => ids.map((i) => `${i.scheme}:${i.normalized}`);

describe('citations found in running text', () => {
  it('finds each report form where it is, and maps it back to the words as printed', () => {
    const text =
      'In Indore Development Authority v. Manoharlal (2020) 8 SCC 129 : [2020] 3 S.C.R. 1, this Court followed ' +
      'Kesavananda Bharati [1973] Supp. S.C.R. 1 and 2023 INSC 1051; see also AIR 1965 P & H 260.';
    const found = findCitations(text);
    expect(keys(found)).toEqual([
      'scc:2020-8-129',
      'scr:2020-3-1',
      'scr:1973-supp-1',
      'neutral:2023-insc-1051',
      'air:1965-p&h-260',
    ]);
    expect(found.map((f) => text.slice(f.index, f.end))).toEqual([
      '(2020) 8 SCC 129',
      '[2020] 3 S.C.R. 1',
      '[1973] Supp. S.C.R. 1',
      '2023 INSC 1051',
      'AIR 1965 P & H 260',
    ]);
  });

  it('reads the volume before the supplement, and the online reports, as other ways of writing a report', () => {
    expect(keys(parseCitations('[2002] 5 Suppl. SCR 186; [2002] Supp. 5 SCR 186'))).toEqual(['scr:2002-supp5-186']);
    expect(keys(parseCitations('2011 SCC OnLine Mad 2604; AIR Online 2022 SC 2841'))).toEqual([
      'other_report:scconline-2011-mad-2604',
      'other_report:aironline-2022-sc-2841',
    ]);
  });

  it('skips what it does not know and never reads a number inside a longer one', () => {
    expect(findCitations('(2010) 320 ITR 561 (SC); (1951) 2 All ER 587; 12020 INSC 51; paras 2020 8 SCC')).toEqual([]);
  });
});

describe("the report's own lists", () => {
  it('reads "Case Law Cited" (2023 on): every case, its report numbers, its name and the reporter\'s word', () => {
    const fm = readFrontMatter([
      'Case Law Cited',
      'Kattukandi Edathil Krishnan and Anr. v. Kattukandi Edathil Valsan',
      'and Ors. [2022] 7 SCR 1120 : (2022) 16 SCC 71 : AIR Online',
      '2022 SC 2841; M/s. North Eastern Chemicals Industries (P) Ltd.',
      '& Anr. v. M/s. Ashok Paper Mill (Assam) Ltd. & Anr. [2023] 15',
      'SCR 821 [C.A.No. 2669 of 2013, dated 11.12.2023 passed by the',
      'Supreme Court] – referred to.',
      'Sahney Steel & Press Works Ltd. v. Commissioner of Income Tax, 1997 INSC 664 : [1997] Supp.',
      '4 SCR 189 : (1997) 7 SCC 764 – relied on.',
      'Commissioner of Income-tax v. Karaikal Chlorates Ltd., 2011',
      'SCC OnLine Mad 2604 – referred to.',
      'List of Acts',
      'Code of Civil Procedure, 1908; Limitation Act, 1963.',
      'List of Keywords',
      'Order XX Rule 12 of Code of Civil Procedure, 1908; Mesne profits;',
      'Limitation Act, Article 59; Article 21 of the Constitution.',
      'Case Arising From',
      'CIVIL APPELLATE JURISDICTION: Civil Appeal No. 14293 of 2024',
    ]);
    expect(fm.casesCited.map((c) => [c.name, keys(c.ids), c.treatment])).toEqual([
      [
        'Kattukandi Edathil Krishnan and Anr. v. Kattukandi Edathil Valsan and Ors.',
        ['scr:2022-7-1120', 'scc:2022-16-71', 'other_report:aironline-2022-sc-2841'],
        'referred to',
      ],
      [
        'M/s. North Eastern Chemicals Industries (P) Ltd. & Anr. v. M/s. Ashok Paper Mill (Assam) Ltd. & Anr.',
        ['scr:2023-15-821'],
        'referred to',
      ],
      [
        'Sahney Steel & Press Works Ltd. v. Commissioner of Income Tax',
        ['neutral:1997-insc-664', 'scr:1997-supp4-189', 'scc:1997-7-764'],
        'relied on',
      ],
      [
        'Commissioner of Income-tax v. Karaikal Chlorates Ltd.',
        ['other_report:scconline-2011-mad-2604'],
        'referred to',
      ],
    ]);
    expect(fm.acts).toEqual(['Code of Civil Procedure, 1908', 'Limitation Act, 1963']);
    expect(fm.keywords).toContain('Limitation Act, Article 59');
  });

  it('reads "Case Law Reference" (before 2023): no names, but the paragraphs that cite each case', () => {
    const fm = readFrontMatter([
      'Case Law Reference',
      '[1984] 1 SCR 73 relied on Para 14',
      '(2005) 13 SCC 744 relied on Para 12',
      '[2014] 1 SCR 783 referred to Para 3.1, 3.3',
      '(1951) 2 ALL ER 587 referred to Paras 16 and 18',
      'CIVIL APPELLATE JURISDICTION: Civil Appeal No. 4695-',
    ]);
    expect(fm.casesCited.map((c) => [c.name, keys(c.ids), c.treatment, c.paras])).toEqual([
      [null, ['scr:1984-1-73'], 'relied on', ['14']],
      [null, ['scc:2005-13-744'], 'relied on', ['12']],
      [null, ['scr:2014-1-783'], 'referred to', ['3.1', '3.3']],
      // A report the rules do not know is kept as printed, with no identifier: never guessed.
      [null, [], 'referred to', ['16', '18']],
    ]);
    expect(fm.casesCited[3]!.printed).toBe('(1951) 2 ALL ER 587 referred to Paras 16 and 18');
  });

  it('splits cases run together, whatever separates them: one case is one chain of report numbers joined by ":"', () => {
    const fm = readFrontMatter([
      'Case Law Cited',
      'Chitresh Kumar Chopra v. State (Govt. of NCT of Delhi), [2009] 13 SCR 230 : (2009) 16 SCC 605, Director of',
      'Enforcement v. MCTM Corp. Pvt. Ltd. & Ors., [1996] 1 SCR 215 : AIR 1996 SC 1100 – referred to.',
      'Case Law Reference',
      '[2010] 13 SCR 851 referred to Para 8(i) [1952] SCR 1091 referred to Para 8(ii)',
      'AIR 1956 SC 319 (1974) 1 SCC 82 referred to Para 99(vii)',
    ]);
    expect(fm.casesCited.map((c) => [c.name, keys(c.ids), c.paras])).toEqual([
      ['Chitresh Kumar Chopra v. State (Govt. of NCT of Delhi)', ['scr:2009-13-230', 'scc:2009-16-605'], []],
      ['Director of Enforcement v. MCTM Corp. Pvt. Ltd. & Ors.', ['scr:1996-1-215', 'air:1996-sc-1100'], []],
      [null, ['scr:2010-13-851'], ['8(i)']],
      [null, ['scr:1952-0-1091'], ['8(ii)']],
      // Two report numbers with nothing joining them: two cases, both cited in paragraph 99(vii).
      [null, ['air:1956-sc-319'], ['99(vii)']],
      [null, ['scc:1974-1-82'], ['99(vii)']],
    ]);
  });

  it('knows report numbers that cannot be one case', () => {
    const ids = (...k: string[]) => k.map((x) => ({ scheme: x.split(':')[0]!, normalized: x.split(':')[1]! }));
    expect(oneCase(ids('scr:1973-supp-1', 'scc:1973-4-225', 'air:1973-sc-1461'))).toBe(true);
    expect(oneCase(ids('scr:2019-12-1', 'scc:2020-3-1'))).toBe(true); // decided in December, reported next year
    expect(oneCase(ids('scc:2005-2-65', 'scc:2012-7-433'))).toBe(false); // two SCC numbers
    expect(oneCase(ids('air:1957-sc-425', 'neutral:2014-insc-1045'))).toBe(false); // 57 years apart
    expect(oneCase(ids('other_report:scconline-2019-sc-1', 'other_report:scale-2019-2-3'))).toBe(true);
  });

  it('reads a new word for how a case was used, without a list of words', () => {
    const fm = readFrontMatter(['Case Law Cited', 'A v. B [2001] 1 SCR 5 – held per incuriam.']);
    expect(fm.casesCited[0]!.treatment).toBe('held per incuriam');
  });
});

describe("whose Article: the Constitution's or another instrument's", () => {
  const of = (text: string, listItem = false) =>
    articleRefs(text, { listItem }).map((r) => `${r.article}:${r.instrument}`);

  it('ties an Article to the Constitution only when the text does', () => {
    expect(of('Article 21 of the Constitution of India guarantees')).toEqual(['21:constitution']);
    expect(of('Articles 14, 19(1)(a) and 21 of our Constitution')).toEqual([
      '14:constitution',
      '19:constitution',
      '21:constitution',
    ]);
    expect(of('Headnotes Constitution of India – Arts.16(4-A), 16(4-B), 335 – Reservation')).toEqual([
      '16:constitution',
      '335:constitution',
    ]);
    expect(of('Articles 25 to 28 of the Constitution')).toEqual([
      '25:constitution',
      '26:constitution',
      '27:constitution',
      '28:constitution',
    ]);
    expect(of('Article 31-C of the Constitution')).toEqual(['31C:constitution']);
    expect(of('Article 21 will have no application')).toEqual(['21:null']);
  });

  it('knows another instrument by its name, whatever it is', () => {
    expect(of('Article 59 of the Limitation Act, 1963')).toEqual(['59:other']);
    expect(of('Limitation Act, Article 59', true)).toEqual(['59:other']);
    expect(of('Article 8 of the European Convention on Human Rights')).toEqual(['8:other']);
    expect(of('Article 1 of the German Constitution and Article 90 of the Draft Constitution')).toEqual([
      '1:other',
      '90:other',
    ]);
    expect(of('Article 22 of the Constitution of Ireland')).toEqual(['22:other']);
    expect(
      of(
        'section 4 of the Constitution (Forty-second Amendment) Act; Article 31C of the Constitution (Twenty-fifth Amendment) Act',
      ),
    ).toEqual(['31C:other']);
  });

  it('does not take a case name or the next Article for an instrument', () => {
    expect(of('Article 32 in Lokniti Foundation')).toEqual(['32:null']);
    expect(of('Article 109(2) to Article 109(5)')).toEqual(['109:null', '109:null']);
    expect(of('Article 21 in Part III of the Constitution')).toEqual(['21:null']);
    expect(of('Article 21 under Part III of the Constitution')).toEqual(['21:constitution']);
  });

  it('settles a bare Article by its own paragraph first, then by how the judgment uses it most', () => {
    const refs = [
      { article: '19', instrument: 'other' as const, group: 'p1', index: 0 }, // "Article 19 of the Report"
      { article: '19', instrument: null, group: 'p1', index: 50 }, // the same paragraph: the Report's
      { article: '19', instrument: 'constitution' as const, group: 'p2', index: 0 },
      { article: '19', instrument: 'constitution' as const, group: 'p3', index: 0 },
      { article: '19', instrument: null, group: 'p4', index: 0 }, // elsewhere: the Constitution's, used most
      { article: '8', instrument: 'other' as const, group: 'p5', index: 0 }, // Article 8 of the Convention
      { article: '8', instrument: null, group: 'p6', index: 0 }, // never tied to the Constitution: unsettled
      { article: '21', instrument: null, group: 'p7', index: 0 }, // never tied to anything: unsettled
    ];
    expect(settleArticles(refs)).toEqual([
      'other',
      'other',
      'constitution',
      'constitution',
      'constitution',
      'other',
      null,
      null,
    ]);
  });
});

describe('a citation named by the words around it', () => {
  it('needs a distinctive party of the held case; a generic one does not count', () => {
    const title = 'Indore Development Authority v. Manoharlal And Ors. Etc.';
    expect(partyNamedIn(title, 'In view of the law laid down in Indore Development Authority (supra)')).toBe(true);
    expect(partyNamedIn(title, 'In view of the law laid down in Pune Municipal Corporation')).toBe(false);
    expect(partyNamedIn('State of U.P. v. Union of India', 'the State of U.P. and the Union of India')).toBe(false);
  });
});

describe('running heads, found from the document itself', () => {
  const line = (text: string, y: number): PdfLine => ({ text, size: 10, x: 72, y, marks: [] });
  const page = (n: number, body: string[]) => [
    ...body.slice(0, 2).map((t, i) => line(t, 500 - i * 14)),
    // e-SCR draws its heads in the middle of the page's text order, at the same height on every page.
    line(n % 2 ? `[2025] 3 S.C.R. ${83 + n}` : `${83 + n} [2025] 3 S.C.R.`, 625),
    line(n % 2 ? 'Dharmendra Kumar @ Dhamma v. State of Madhya Pradesh' : 'Digital Supreme Court Reports', 602),
    ...body.slice(2).map((t, i) => line(t, 472 - i * 14)),
  ];
  const pages: PdfLine[][] = [
    page(1, [
      'DHARMENDRA KUMAR @ DHAMMA',
      'v.',
      'STATE OF MADHYA PRADESH',
      'Case Law Cited',
      'A v. B [2001] 1 SCR 5 – relied on.',
      'JUDGMENT',
    ]),
    page(2, ['1. The appellant was convicted and the', 'trial court held that PW-9 identified the']),
    page(3, ['appellant as one of the dacoits.', '2. The appeal is allowed.']),
    page(4, ['3. xxx xxx xxx', 'and so the order stands.']),
  ];
  // Footnotes at the foot of two pages: alike with their numbers aside, but they differ in more than a page number.
  pages[2]!.push(line('(2019) 4 SCC 1', 60));
  pages[3]!.push(line('(2020) 8 SCC 129', 60));
  // A line the court wrote, twice at the same height, but on 2 of the 6 even pages: not a running head.
  for (let n = 5; n <= 12; n++) pages.push(page(n, [`${n}. Paragraph ${n} of the court.`]));
  pages[5]!.push(line('(emphasis supplied)', 300));
  pages[9]!.push(line('(emphasis supplied)', 300)); // pages 6 and 10
  // Only one number differs here, but it does not move with the pages: still a footnote.
  pages[0]!.push(line('2022 SCC OnLine SC 297', 40));
  pages[2]!.push(line('2022 SCC OnLine SC 1850', 40));
  const doc: PdfLines = { pages: pages.map((lines, i) => ({ pageNo: i + 1, lines })), scanned: false, bodySize: 10 };
  const hint = { caseName: 'Dharmendra Kumar @ Dhamma v. State of Madhya Pradesh', decidedOn: null, court: null };

  it('drops lines printed at the same height on several pages, whatever they say', () => {
    const heads = runningHeadKeys(doc.pages);
    expect(heads.size).toBe(4);
    const text = pdfToJudgment(doc, hint)
      .blocks.map((b) => b.text)
      .join(' ');
    expect(text).not.toMatch(/Digital Supreme Court Reports|S\.C\.R\.|Dhamma v\./);
    expect(text).toContain('trial court held that PW-9 identified the appellant as one of the dacoits.');
    expect(text).toContain('(2019) 4 SCC 1');
    expect(text).toContain('(2020) 8 SCC 129');
    expect(text).toContain('2022 SCC OnLine SC 1850');
    expect(text.match(/\(emphasis supplied\)/g)).toHaveLength(2);
  });

  it("gives the citation map the head before the court's text", () => {
    expect(headLinesOf(doc, hint)).toContain('A v. B [2001] 1 SCR 5 – relied on.');
  });
});
