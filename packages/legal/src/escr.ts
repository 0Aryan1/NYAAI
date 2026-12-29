/**
 * Supreme Court Reports (e-SCR) records (pure). The Supreme Court's e-SCR is the official law report; its search page
 * needs a captcha, so the loader reads the same PDFs and their catalogue from a public mirror of e-SCR (see
 * services/escr). Here: choosing the record that is the named case, and naming it.
 */
import { casePartyWords, pickCaseHit, type CaseHit } from './gaps.ts';

export interface EscrRecord {
  /** "ASSOCIATE BUILDERS versus DELHI DEVELOPMENT AUTHORITY" */
  title: string;
  /** "[2014] 13 S.C.R. 895" */
  citation: string | null;
  /** Neutral citation, "2014 INSC 809". */
  neutralCitation: string | null;
  /** ISO date, from e-SCR's "25-11-2014". */
  decidedOn: string | null;
  /** e-SCR file key, "2014_13_895_956" (year, volume, first page, last page). */
  path: string;
  /** The mirror's year folder for the file. */
  year: string;
  judges: string | null;
  /** English text available ("ENG" listed, or nothing listed). */
  english: boolean;
}

/** "25-11-2014" → "2014-11-25". */
export function escrDate(d: string | null | undefined): string | null {
  const m = /^(\d{1,2})-(\d{1,2})-(\d{4})$/.exec(d?.trim() ?? '');
  return m ? `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}` : null;
}

/** Pages in the report, from the file key's first and last page: the judgment is longer than a later order. */
export function escrPages(path: string): number {
  const m = /_(\d+)_(\d+)$/.exec(path);
  return m ? Math.max(1, Number(m[2]) - Number(m[1]) + 1) : 1;
}

/** "COX AND KINGS LTD. versus SAP INDIA PVT. LTD. & ANR." → "COX AND KINGS LTD. v. SAP INDIA PVT. LTD. & ANR." */
export function escrCaseName(title: string): string {
  return title
    .replace(/\s+versus\s+/i, ' v. ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The e-SCR record that is the named case: party words must match (or every one of `titleWords`), the decision year
 * breaks ties, then the longer report (a later order in the same matter is short).
 */
export function pickEscrRecord(
  caseName: string,
  records: EscrRecord[],
  opts: { year?: number | null; titleWords?: string[] } = {},
): EscrRecord | null {
  const hits = records
    .filter((r) => r.english)
    .map(
      (r) =>
        ({
          title: escrCaseName(r.title),
          publishdate: r.decidedOn,
          docsource: 'Supreme Court of India',
          docsize: escrPages(r.path),
          r,
        }) satisfies CaseHit & { r: EscrRecord },
    );
  return pickCaseHit(caseName, hits, { year: opts.year, court: 'SC', titleWords: opts.titleWords })?.r ?? null;
}

/**
 * Second chance when the names are spelt differently (Indian Kanoon's "Vidaya Devi", "Hyaliram Jagannath"): the one
 * record decided on the same day whose title has a distinctive word of either party. Two or more such records → none.
 */
export function pickEscrByDate(caseName: string, records: EscrRecord[], decidedOn: string): EscrRecord | null {
  const words = casePartyWords(caseName).filter((w): w is string => !!w);
  if (!words.length) return null;
  const hits = records.filter(
    (r) =>
      r.english &&
      r.decidedOn === decidedOn &&
      words.some((w) => new RegExp(`(?:^|[^a-z])${w}(?:[^a-z]|$)`).test(r.title.toLowerCase())),
  );
  return hits.length === 1 ? hits[0]! : null;
}

/**
 * "KOLKATA MUNICIPAL CORPORATION & ANR. versus BIMAL KUMAR SHAH & ORS" → "Kolkata Municipal Corporation & Anr. v.
 * Bimal Kumar Shah & Ors". e-SCR's catalogue prints names in capitals; short words without a vowel ("NHPC", "HSCC")
 * and initials ("D.Y.") stay in capitals, as do "M/S" and Roman numerals.
 */
export function escrTitle(title: string): string {
  const name = escrCaseName(title);
  if (/[a-z]/.test(name.replace(/\bv\.\s/, ''))) return name;
  const SMALL = new Set(['of', 'the', 'and', 'for', 'in', 'on', 'at', 'to', 'by', 'v.', 'vs.', 'alias']);
  // Abbreviations that are words, not acronyms.
  const WORDS = new Set([
    'LTD',
    'PVT',
    'ANR',
    'ORS',
    'MR',
    'MRS',
    'DR',
    'SMT',
    'ST',
    'CO',
    'CORPN',
    'GOVT',
    'DY',
    'JT',
    'THR',
    'LR',
    'LRS',
  ]);
  return name
    .split(' ')
    .map((w, i) => {
      const lower = w.toLowerCase();
      if (i > 0 && SMALL.has(lower)) return lower;
      if (/^(?:[A-Z]\.){1,4}[A-Z]?\.?$/.test(w) || w === 'M/S' || /^[IVX]{2,5}$/.test(w)) return w;
      const letters = w.replace(/[^A-Z]/g, '');
      if (letters.length >= 2 && letters.length <= 5 && !/[AEIOUY]/.test(letters) && !WORDS.has(letters)) return w;
      return lower.replace(/(^|[^a-z’'])([a-z])/g, (_m, a: string, b: string) => a + b.toUpperCase());
    })
    .join(' ');
}

/** What the official PDF itself prints on its first page (e-SCR front matter). Null where it prints nothing readable. */
export interface EscrFront {
  /** "[2024] 5 S.C.R. 831" (a supplementary volume: "[2005] SUPP. 1 S.C.R. 418"). */
  scr: string | null;
  /** "2024 INSC 435". */
  neutral: string | null;
  /** The report's first page number, when the running head is only a page number (older typeset reports: "275"). */
  firstPage: number | null;
  /** ISO date of the judgment, from "16 May 2024", "NOVEMBER 26, 2019" or "JULY 03,2017". */
  decidedOn: string | null;
}

const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];
const MONTH = MONTHS.join('|');
const iso = (y: string, m: string, d: string) => {
  const mi = MONTHS.indexOf(m.toLowerCase());
  const day = Number(d);
  if (mi < 0 || day < 1 || day > 31) return null;
  return `${y}-${String(mi + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
};

/**
 * Reads the citation and date the report prints at the top of its first page. Only the head is read (the lines before
 * the Bench, "Issue for Consideration" or the headnotes), so a date or citation inside the headnotes is never taken.
 */
export function readEscrFront(firstPageLines: string[]): EscrFront {
  const lines = firstPageLines
    .map((t) => t.replace(/\s+/g, ' ').trim())
    // The reporter's margin letters and the author mark's legend.
    .filter((t) => t && !/^[A-H]$/.test(t) && !/^\*\s*Author$/i.test(t));
  const stop = lines.findIndex((t) => /^Issue for Consideration$|^Headnotes?$|JJ?\.\s*[\])I1|]?$/i.test(t));
  const head = lines.slice(0, Math.min(stop >= 0 ? stop + 1 : 14, 14));
  const text = head.join(' ');
  const scr = /\[(\d{4})\]\s*(SUPP\.?\s*)?(\d{1,2})\s*S\.?\s?C\.?\s?R\.?\s*(\d{1,5})\b/i.exec(text);
  const neutral = /\b(\d{4})\s*INSC\s*(\d{1,5})\b/i.exec(text);
  const page = scr ? null : head.slice(0, 3).find((t) => /^\d{1,5}$/.test(t));
  const dmy = new RegExp(String.raw`\b(\d{1,2})\s+(${MONTH})\s*,?\s*(\d{4})\b`, 'i').exec(text);
  const mdy = new RegExp(String.raw`\b(${MONTH})\s+(\d{1,2})\s*,\s*(\d{4})\b`, 'i').exec(text);
  return {
    scr: scr ? `[${scr[1]}] ${scr[2] ? 'SUPP. ' : ''}${Number(scr[3])} S.C.R. ${Number(scr[4])}` : null,
    neutral: neutral ? `${neutral[1]} INSC ${Number(neutral[2])}` : null,
    firstPage: page ? Number(page) : null,
    decidedOn: dmy ? iso(dmy[3]!, dmy[2]!, dmy[1]!) : mdy ? iso(mdy[3]!, mdy[1]!, mdy[2]!) : null,
  };
}

export type EscrField = 'neutral_citation' | 'scr_citation' | 'decided_on';

/** Where the catalogue and the PDF disagree, and which value the library uses. */
export interface EscrDisagreement {
  field: EscrField;
  catalogue: string;
  document: string;
  used: 'catalogue' | 'document';
}

export interface EscrChecked {
  /** "[2024] 5 S.C.R. 831; 2024 INSC 435": the values the library records. */
  citation: string | null;
  decidedOn: string | null;
  disagreements: EscrDisagreement[];
}

const neutralKey = (s: string) => /(\d{4})\s*INSC\s*(\d+)/i.exec(s)?.slice(1).map(Number).join('-') ?? null;
const scrKey = (s: string) => {
  const m = /\[(\d{4})\]\s*(SUPP\.?\s*)?(\d{1,2})\s*S\.?\s?C\.?\s?R\.?\s*(\d+)/i.exec(s);
  return m ? `${m[1]}-${m[2] ? 'supp' : ''}${Number(m[3])}-${Number(m[4])}` : null;
};
const scrPage = (s: string) => Number(/S\.?\s?C\.?\s?R\.?\s*(\d+)/i.exec(s)?.[1] ?? NaN);

/**
 * The catalogue's record checked against what its PDF prints (library plan step 13). A typeset PDF is the report
 * itself, so where the two disagree its value is used; a scanned PDF's text was read by a machine and a digit may be
 * misread, so the catalogue's value is kept. Either way the disagreement goes to the library editor. A value only one
 * side has is used as it is (the catalogue lacks some neutral citations; older reports print none).
 */
export function checkEscrRecord(record: EscrRecord, front: EscrFront, scanned: boolean): EscrChecked {
  const disagreements: EscrDisagreement[] = [];
  const pick = (field: EscrField, cat: string | null, doc: string | null, same: (a: string, b: string) => boolean) => {
    if (!cat) return doc;
    if (!doc) return cat;
    // The same citation: the typeset PDF's own printing is kept.
    if (same(cat, doc)) return scanned ? cat : doc;
    const used = scanned ? 'catalogue' : 'document';
    disagreements.push({ field, catalogue: cat, document: doc, used });
    return used === 'document' ? doc : cat;
  };
  const neutral = pick(
    'neutral_citation',
    record.neutralCitation,
    front.neutral,
    (a, b) => neutralKey(a) !== null && neutralKey(a) === neutralKey(b),
  );
  let scr: string | null;
  if (front.scr || !record.citation || front.firstPage === null)
    scr = pick('scr_citation', record.citation, front.scr, (a, b) => scrKey(a) !== null && scrKey(a) === scrKey(b));
  else {
    // An older report prints only its page number: it must be the catalogue citation's first page.
    scr = record.citation;
    if (scrPage(record.citation) !== front.firstPage)
      disagreements.push({
        field: 'scr_citation',
        catalogue: record.citation,
        document: `first page ${front.firstPage}`,
        used: 'catalogue',
      });
  }
  const decidedOn = pick('decided_on', record.decidedOn, front.decidedOn, (a, b) => a === b);
  return { citation: [scr, neutral].filter(Boolean).join('; ') || null, decidedOn, disagreements };
}
