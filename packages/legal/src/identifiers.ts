/**
 * Citations and identifiers in one standard form (library plan step 7; docs/library-format.md sections 1, 3 and 6).
 *
 * - `parseCitations` reads a citation line ("AIR 1984 SC 1622; [1985] 1 S.C.R. 88; 1984 INSC 121") into identifiers:
 *   a scheme, the words as printed, and a normalized form that is the same however the report is written.
 * - `workKey` gives a work its stable address (`in/act/2013-18`, `in/sc/2024-insc-735`, `in/constitution`), and
 *   `unitKeys` gives each unit one under it (`in/act/2013-18/s/2/ss/1`, `in/sc/2024-insc-735/p/12`). Citations lock to
 *   these, so they survive reloads and copy swaps.
 *
 * Nothing is guessed: a citation in a report this file does not know is left as printed, and a work with no
 * dependable number (an Act without its Act number, a High Court judgment without its CNR) gets no key.
 */
import type { IdentifierScheme } from '@nyaai/shared';

export interface Identifier {
  scheme: IdentifierScheme;
  /** As printed. */
  value: string;
  /** The same however it is written: `2024-insc-735`, `1985-1-88`, `1993-supp3-22`, `1984-sc-1622`. */
  normalized: string;
}

const num = (x: string) => String(Number(x));
/** `supp3` for a supplementary volume, else the volume number. */
const vol = (supp: string | undefined, v: string | undefined) => `${supp ? 'supp' : ''}${v ? num(v) : ''}`;

type Rule = { scheme: IdentifierScheme; re: RegExp; norm: (m: RegExpExecArray) => string; scOnly?: boolean };

/** Each rule reads one whole citation (the line is cut at ";" and ","), after upper-casing and dropping dots. */
const RULES: Rule[] = [
  // The Supreme Court's neutral citation: 2024 INSC 735.
  { scheme: 'neutral', re: /^(\d{4}) ?INSC ?(\d+)$/, norm: (m) => `${m[1]}-insc-${num(m[2]!)}` },
  // Supreme Court Reports: [1985] 1 SCR 88, [1985]1SCR88, [1993] SUPP 3 SCR 22, [1950] SCR 88, (2019) 4 SCR 1,
  // 1967 SCR (1) 293, 1988 SCR SUPL (3) 826, 1973 (1) SCR 139.
  {
    scheme: 'scr',
    re: /^[[(](\d{4})[\])] ?(SUPP|SUPPL|SUPL)? ?(\d{1,2})? ?SCR ?(\d+)$/,
    norm: (m) => `${m[1]}-${vol(m[2], m[3]) || '0'}-${num(m[4]!)}`,
  },
  {
    scheme: 'scr',
    re: /^(\d{4}) ?SCR ?(SUPP|SUPPL|SUPL)? ?\((\d{1,2})\) ?(\d+)$/,
    norm: (m) => `${m[1]}-${vol(m[2], m[3])}-${num(m[4]!)}`,
  },
  { scheme: 'scr', re: /^(\d{4}) ?\((\d{1,2})\) ?SCR ?(\d+)$/, norm: (m) => `${m[1]}-${num(m[2]!)}-${num(m[3]!)}` },
  // The volume before the supplement: [2002] 5 SUPPL SCR 186, [1996] 9 SUPP SCR 982 (the same as SUPP 5).
  {
    scheme: 'scr',
    re: /^[[(](\d{4})[\])] ?(\d{1,2}) ?(?:SUPP|SUPPL|SUPL) ?SCR ?(\d+)$/,
    norm: (m) => `${m[1]}-supp${num(m[2]!)}-${num(m[3]!)}`,
  },
  // Supreme Court Cases: (1984) 4 SCC 116, (1984)4SCC116, (1994) SUPP 1 SCC 644, 2000 (4) SCC 326, 1972 2 SCC 200,
  // 1994 SCC SUPL (1) 644, 1994 (1) SCC(SUPP) 644, 1994 SCC (SUPP) 1 644. Not the parallel series (SCC (Cri)).
  {
    scheme: 'scc',
    re: /^\((\d{4})\) ?(SUPP|SUPPL|SUPL)? ?(\d{1,2}) ?SCC ?(\d+)$/,
    norm: (m) => `${m[1]}-${vol(m[2], m[3])}-${num(m[4]!)}`,
  },
  { scheme: 'scc', re: /^(\d{4}) ?\((\d{1,2})\) ?SCC ?(\d+)$/, norm: (m) => `${m[1]}-${num(m[2]!)}-${num(m[3]!)}` },
  { scheme: 'scc', re: /^(\d{4}) (\d{1,2}) SCC (\d+)$/, norm: (m) => `${m[1]}-${num(m[2]!)}-${num(m[3]!)}` },
  {
    scheme: 'scc',
    re: /^(\d{4}) ?SCC ?\(?(?:SUPP|SUPPL|SUPL)\)? ?\((\d{1,2})\) ?(\d+)$/,
    norm: (m) => `${m[1]}-supp${num(m[2]!)}-${num(m[3]!)}`,
  },
  {
    scheme: 'scc',
    re: /^(\d{4}) ?\((\d{1,2})\) ?SCC ?\((?:SUPP|SUPPL|SUPL)\) ?(\d+)$/,
    norm: (m) => `${m[1]}-supp${num(m[2]!)}-${num(m[3]!)}`,
  },
  {
    scheme: 'scc',
    re: /^(\d{4}) ?SCC ?\((?:SUPP|SUPPL|SUPL)\) ?(\d{1,2}) (\d+)$/,
    norm: (m) => `${m[1]}-supp${num(m[2]!)}-${num(m[3]!)}`,
  },
  {
    scheme: 'scc',
    re: /^(\d{4}) ?(?:SUPP|SUPPL|SUPL) ?\((\d{1,2})\) ?SCC ?(\d+)$/,
    norm: (m) => `${m[1]}-supp${num(m[2]!)}-${num(m[3]!)}`,
  },
  // All India Reporter: AIR 1984 SC 1622, AIR1984SC1622, AIR 1994 SUPREME COURT 860, AIR 1990 BOM 12. Not
  // "AIR 2015 SC (CIV) 655" or "1994 AIR SCW 252", which are other series.
  {
    scheme: 'air',
    re: /^AIR ?(\d{4}) ?(SUPREME COURT|[A-Z]{1,12} ?& ?[A-Z]{1,12}|[A-Z]{2,12}) ?(\d+)$/,
    norm: (m) => `${m[1]}-${m[2] === 'SUPREME COURT' ? 'sc' : m[2]!.toLowerCase().replace(/ /g, '')}-${num(m[3]!)}`,
  },
  // The online reports of unreported judgments: 2011 SCC OnLine Mad 2604, AIR Online 2022 SC 2841 (kept as
  // other_report, so two judgments citing the same unreported case are seen to cite one case).
  {
    scheme: 'other_report',
    re: /^(\d{4}) ?SCC ?ONLINE ?([A-Z]{1,12}(?: ?& ?[A-Z]{1,12})?) ?(\d+)$/,
    norm: (m) => `scconline-${m[1]}-${m[2]!.toLowerCase().replace(/ /g, '')}-${num(m[3]!)}`,
  },
  {
    scheme: 'other_report',
    re: /^AIR ?ONLINE ?(\d{4}) ?([A-Z]{1,12}(?: ?& ?[A-Z]{1,12})?) ?(\d+)$/,
    norm: (m) => `aironline-${m[1]}-${m[2]!.toLowerCase().replace(/ /g, '')}-${num(m[3]!)}`,
  },
  // "1984 AIR 1622": the court left out, as Kanoon prints Supreme Court reports. Read only on a Supreme Court judgment.
  { scheme: 'air', re: /^(\d{4}) ?AIR ?(\d+)$/, norm: (m) => `${m[1]}-sc-${num(m[2]!)}`, scOnly: true },
  // Two more Supreme Court reporters, kept as other_report: (2000) 3 SCALE 10, 1984(2)SCALE445, (1996) 5 JT 482 (SC).
  {
    scheme: 'other_report',
    re: /^\(?(\d{4})\)? ?\(?(\d{1,2})\)? ?SCALE ?(\d+)$/,
    norm: (m) => `scale-${m[1]}-${num(m[2]!)}-${num(m[3]!)}`,
  },
  {
    scheme: 'other_report',
    re: /^\(?(\d{4})\)? ?\(?(\d{1,2})\)? ?JT ?(\d+)(?: ?\(SC\))?$/,
    norm: (m) => `jt-${m[1]}-${num(m[2]!)}-${num(m[3]!)}`,
  },
];

/** The law-report citations in a citation line, each once. Unknown reports are skipped, never guessed. */
export function parseCitations(line: string | null | undefined, opts: { supremeCourt?: boolean } = {}): Identifier[] {
  if (!line) return [];
  const out = new Map<string, Identifier>();
  for (const printed of line.split(/[;,]/)) {
    const value = printed.trim().replace(/\s+/g, ' ');
    const t = value.toUpperCase().replace(/\./g, '').replace(/\s+/g, ' ').trim();
    if (!t) continue;
    for (const r of RULES) {
      if (r.scOnly && !opts.supremeCourt) continue;
      const m = r.re.exec(t);
      if (!m) continue;
      const id = { scheme: r.scheme, value, normalized: r.norm(m) };
      out.set(`${id.scheme}:${id.normalized}`, out.get(`${id.scheme}:${id.normalized}`) ?? id);
      break;
    }
  }
  return [...out.values()];
}

/** A citation found in running text: where it is (`index`, `end`, in the text given) and what it reads as. */
export interface FoundCitation extends Identifier {
  index: number;
  end: number;
}

/** The same rules, to find a citation anywhere in a text rather than read a whole line. */
const SCAN = RULES.map((r) => ({
  rule: r,
  re: new RegExp(String.raw`(?<![A-Z0-9])(?:${r.re.source.slice(1, -1)})(?![A-Z0-9])`, 'g'),
}));

/**
 * Every law-report citation in a running text ("… in Maneka Gandhi v. Union of India (1978) 1 SCC 248, this Court
 * …"), in order. The same rules as `parseCitations` (one list, so a report form added there is found here too), read
 * on the text upper-cased with its dots out; each hit is mapped back to the words as printed. Where two readings
 * overlap, the one that starts first (then the longer) wins. Unknown reports are skipped, never guessed.
 */
export function findCitations(text: string, opts: { supremeCourt?: boolean } = {}): FoundCitation[] {
  // The flattened text and, for each of its characters, where it came from.
  let flat = '';
  const from: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === '.') continue;
    if (/\s/.test(ch)) {
      if (!flat || flat.endsWith(' ')) continue;
      flat += ' ';
      from.push(i);
      continue;
    }
    for (const u of ch.toUpperCase()) {
      flat += u;
      from.push(i);
    }
  }
  const hits: { start: number; end: number; rule: Rule; m: RegExpExecArray }[] = [];
  for (const { rule, re } of SCAN) {
    if (rule.scOnly && !opts.supremeCourt) continue;
    re.lastIndex = 0;
    for (let m = re.exec(flat); m; m = re.exec(flat)) {
      hits.push({ start: m.index, end: m.index + m[0].length, rule, m });
      if (m[0].length === 0) re.lastIndex++;
    }
  }
  hits.sort((a, b) => a.start - b.start || b.end - a.end);
  const out: FoundCitation[] = [];
  let upTo = -1;
  for (const h of hits) {
    if (h.start < upTo) continue;
    upTo = h.end;
    const index = from[h.start]!;
    const end = from[h.end - 1]! + 1;
    out.push({
      scheme: h.rule.scheme,
      value: text.slice(index, end).replace(/\s+/g, ' '),
      normalized: h.rule.norm(h.m),
      index,
      end,
    });
  }
  return out;
}

/** Identifiers carried by a copy's link: Indian Kanoon's document number, or the eSCR file (`2019_17_275_304`). */
export function urlIdentifiers(url: string | null | undefined): Identifier[] {
  if (!url) return [];
  const tid = /indiankanoon\.org\/doc(?:fragment)?\/(\d+)/.exec(url)?.[1];
  if (tid) return [{ scheme: 'kanoon_tid', value: tid, normalized: num(tid) }];
  const escr = /\/english\/((?:S_)?\d{4}_\d+_\d+_\d+)_EN\.pdf$/i.exec(url)?.[1];
  if (escr) return [{ scheme: 'escr_path', value: escr, normalized: escr.toLowerCase() }];
  return [];
}

/** An Act's own number: Act No. 18 of 2013 (the year of the number, which can differ from the year in its name). */
export function actNumberIdentifier(actNo: number | string | null | undefined, year: number | null | undefined) {
  const n = Number(actNo);
  if (!Number.isInteger(n) || n <= 0 || !year) return null;
  return { scheme: 'act_no', value: `Act No. ${n} of ${year}`, normalized: `${year}-${n}` } satisfies Identifier;
}

export interface WorkForKey {
  type: string;
  courtLevel: string | null;
  identifiers: Identifier[];
  details?: Record<string, unknown> | null;
}

/**
 * A work's stable address and the identifier it came from (that one is the work's primary identifier), or null
 * when the work has no dependable number. Supreme Court judgments: the neutral citation, else SCR, SCC, then AIR.
 */
export function workKey(w: WorkForKey): { key: string; from: Identifier | null } | null {
  const first = (scheme: IdentifierScheme) => w.identifiers.find((i) => i.scheme === scheme) ?? null;
  switch (w.type) {
    case 'constitution':
      return { key: 'in/constitution', from: null };
    case 'act':
    case 'amending_act': {
      const a = first('act_no');
      return a ? { key: `in/act/${a.normalized}`, from: a } : null;
    }
    case 'judgment': {
      if (w.courtLevel !== 'supreme_court') {
        const cnr = first('cnr');
        const court = typeof w.details?.court === 'string' ? slug(w.details.court) : null;
        return cnr && court ? { key: `in/hc/${court}/${cnr.normalized}`, from: cnr } : null;
      }
      const neutral = first('neutral');
      if (neutral) return { key: `in/sc/${neutral.normalized}`, from: neutral };
      const air = w.identifiers.find((i) => i.scheme === 'air' && i.normalized.split('-')[1] === 'sc') ?? null;
      for (const i of [first('scr'), first('scc'), air])
        if (i) return { key: `in/sc/${i.scheme}/${i.normalized}`, from: i };
      return null;
    }
    case 'law_commission_report': {
      const n = Number(w.details?.reportNo);
      return Number.isInteger(n) && n > 0 ? { key: `in/lci/${n}`, from: first('lci_report') } : null;
    }
    case 'debate': {
      const d = w.details?.sittingOn;
      return typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) ? { key: `in/cad/${d}`, from: null } : null;
    }
    case 'paper': {
      const doi = first('doi');
      return doi ? { key: `doi/${doi.normalized}`, from: doi } : null;
    }
    default:
      return null;
  }
}

/** Lower case, letters, digits and dots; anything else one hyphen. "27 (cont.)" → "27-cont". */
export function slug(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9.]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '');
}

export interface UnitForKey {
  id: string;
  seq: number;
  kind: string;
  parentId: string | null;
  section: string | null;
  article: string | null;
  paraNo: string | null;
  opinion: string | null;
  judge: string | null;
  header: string | null;
}

/** The last part of a unit's header: "… › s. 60 Property liable … › sub-s. (2)" → "sub-s. (2)". */
const lastHeader = (h: string | null) => (h ?? '').split('›').pop()!.trim();

/**
 * Each unit's address under the work's key. Acts: `/s/60`, a sub-section `/s/60/ss/2`; the Constitution: `/art/19`,
 * a clause `/art/19/cl/1`; judgments: `/p/12`, a dissent or separate opinion under `/op/<opinion>[-<judge>]`, a
 * headnote `/hn/1`; anything else `/u/<order>`. Where the same address comes twice (a numbered list inside a
 * paragraph, "27 (cont.)"), the later ones get `~2`, `~3` in reading order.
 */
export function unitKeys(work: string, type: string, units: UnitForKey[]): Map<string, string> {
  const sorted = [...units].sort((a, b) => a.seq - b.seq);
  const byId = new Map(sorted.map((u) => [u.id, u]));
  const base = new Map<string, string>();
  let headnotes = 0;
  const own = (u: UnitForKey): string => {
    if (type === 'act' || type === 'amending_act' || type === 'rule' || type === 'regulation') {
      if (u.parentId) {
        const parent = byId.get(u.parentId);
        const m = /^sub-s\. \((\w+)\)$/i.exec(lastHeader(u.header));
        if (parent && m) return `${own(parent)}/ss/${slug(m[1]!)}`;
      } else if (u.section) return `/s/${slug(u.section)}`;
    } else if (type === 'constitution') {
      if (u.parentId) {
        const parent = byId.get(u.parentId);
        const m = /^cl\. \((\w+)\)$/i.exec(lastHeader(u.header));
        if (parent && m) return `${own(parent)}/cl/${slug(m[1]!)}`;
      } else if (u.article) return `/art/${slug(u.article)}`;
    } else if (type === 'judgment') {
      if (u.kind === 'headnote') return `/hn/${++headnotes}`;
      if (u.paraNo) {
        const separate = u.opinion && !['majority', 'unknown'].includes(u.opinion);
        const judge = u.judge ? slug(u.judge.split(/\s+/).pop()!) : '';
        return `${separate ? `/op/${slug(u.opinion!)}${judge ? `-${judge}` : ''}` : ''}/p/${slug(u.paraNo)}`;
      }
    }
    return `/u/${u.seq}`;
  };
  for (const u of sorted) if (!base.has(u.id)) base.set(u.id, own(u));
  const seen = new Map<string, number>();
  const out = new Map<string, string>();
  for (const u of sorted) {
    const k = base.get(u.id)!;
    const n = (seen.get(k) ?? 0) + 1;
    seen.set(k, n);
    out.set(u.id, `${work}${k}${n > 1 ? `~${n}` : ''}`);
  }
  return out;
}
