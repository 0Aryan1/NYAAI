/**
 * The citation map (`buildLinks`, `matchLinks`; migration 0038), as the library role: the report's list and the
 * citations in the text become links; a citation is matched to a held judgment only with both keys (a report number
 * and a party name), also through report numbers printed together elsewhere in the library; a misprint stays
 * unmatched; a bare Article is linked only when the judgment ties it to the Constitution; a link the editor confirmed
 * survives a rebuild. Creates its own shared judgments (report numbers of 1890, which no real report has) and removes
 * them.
 */
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PdfLine, PdfLines } from '@nyaai/legal';
import { buildLinks, matchLinks, missingWorks } from '../../src/services/ingest/links.ts';
import type { Storage } from '../../src/services/storage/index.ts';
import { sharedLibraryId } from '../helpers.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
try {
  process.loadEnvFile(path.resolve(here, '../../../../.env'));
} catch {
  /* CI passes env directly */
}

async function stackUp(): Promise<boolean> {
  if (!process.env.DATABASE_URL_MIGRATE || !process.env.DATABASE_URL_LIBRARY) return false;
  const c = new pg.Client({ connectionString: process.env.DATABASE_URL_MIGRATE, connectionTimeoutMillis: 1500 });
  try {
    await c.connect();
    return (await c.query("select to_regclass('public.source_links') is not null as ok")).rows[0]?.ok === true;
  } catch {
    return false;
  } finally {
    await c.end().catch(() => {});
  }
}
const up = await stackUp();

/** Never read: every test judgment's front matter is passed in as the PDF already read. */
const noStorage = {} as Storage;
/** A report's first page: the given head, then the court's text (as long as a real judgment's, so the head is the
 * front matter it is). */
const doc = (head: string[]): PdfLines => ({
  pages: [
    {
      pageNo: 1,
      lines: [
        ...head,
        'JUDGMENT',
        ...Array.from({ length: 30 }, (_, i) => `${i + 1}. The court's paragraph ${i + 1}.`),
      ].map((text, i): PdfLine => ({ text, size: 10, x: 72, y: 700 - i * 14, marks: [] })),
    },
  ],
  scanned: false,
  bodySize: 10,
});

describe.skipIf(!up)('the citation map (integration)', () => {
  let owner: pg.Pool, library: pg.Pool, globalId: string;
  const made: string[] = [];
  // Report numbers no real judgment has: the year 1890, pages from this run.
  const n = 10_000 + Math.floor(Math.random() * 80_000);
  const scrB = `[1890] 3 SCR ${n}`;
  const sccB = `(1890) 5 SCC ${n}`;

  async function judgment(title: string, paras: string[], opts: { headnote?: string; scr?: string } = {}) {
    const id = randomUUID();
    made.push(id);
    await owner.query(
      `insert into sources (id, college_id, visibility, type, origin, title, court, court_level, decided_on, content_hash, status)
       values ($1, $2, 'shared', 'judgment', 'court_site', $3, 'Supreme Court of India', 'supreme_court', '2024-02-15', $4, 'live')`,
      [id, globalId, title, `links-${id}`],
    );
    const rows: [string, string, string | null, string][] = [
      ...(opts.headnote ? [['headnote', 'editorial', null, opts.headnote] as [string, string, null, string]] : []),
      ...paras.map((t, i): [string, string, string, string] => ['paragraph', 'judgment', String(i + 1), t]),
    ];
    for (const [i, [kind, part, para, text]] of rows.entries())
      await owner.query(
        `insert into chunks (college_id, visibility, source_id, source_type, status, seq, kind, part, para_no, para_no_source,
                             court, court_level, decided_on, header, text, content_hash)
         values ($1, 'shared', $2, 'judgment', 'live', $3, $4, $5, $6, $7, 'Supreme Court of India', 'supreme_court',
                 '2024-02-15', $8, $9, $10)`,
        [globalId, id, i + 1, kind, part, para, para ? 'court' : null, title, text, `links-${id}-${i}`],
      );
    if (opts.scr) {
      const m = /^\[(\d{4})\] (\d+) SCR (\d+)$/.exec(opts.scr)!;
      await owner.query(
        `insert into source_identifiers (college_id, source_id, scheme, value, normalized, is_primary)
         values ($1, $2, 'scr', $3, $4, true)`,
        [globalId, id, opts.scr, `${m[1]}-${m[2]}-${m[3]}`],
      );
    }
    return id;
  }

  const linksOf = async (id: string) =>
    (
      await owner.query<{
        kind: string;
        found_by: string;
        to_text: string;
        to_source: string | null;
        to_key: string | null;
        unresolved: string | null;
        cited_name: string | null;
        printed_treatment: string | null;
        para_no: string | null;
      }>(
        `select l.kind, l.found_by, l.to_text, l.to_source, l.to_key, l.unresolved, l.cited_name, l.printed_treatment,
                c.para_no
           from source_links l left join chunks c on c.id = l.from_chunk
          where l.from_source = $1 order by l.kind, l.found_by, c.seq nulls first, l.to_text`,
        [id],
      )
    ).rows;

  let held: string, citing: string, other: string;

  beforeAll(async () => {
    owner = new pg.Pool({ connectionString: process.env.DATABASE_URL_MIGRATE, max: 2 });
    library = new pg.Pool({ connectionString: process.env.DATABASE_URL_LIBRARY, max: 2 });
    globalId = await sharedLibraryId(owner);
    held = await judgment('Quokkavale Mills v. State of Kerala', ['1. The held judgment.'], { scr: scrB });
    citing = await judgment(
      'Wombatine Traders v. Union of India',
      [
        `1. In Quokkavale Mills (supra) ${sccB} : ${scrB}, Article 21 was read widely.`,
        `2. Pelicanor Traders v. Heronwick Ltd ${scrB} is not the case it names.`,
        `3. Article 21 applies here; but Article 59 of the Limitation Act, 1963 bars the suit, and Article 59 is strict. See also (1890) 7 SCC ${n}.`,
      ],
      { headnote: 'Constitution of India – Art. 21 – Right to life – Held: ...' },
    );
    other = await judgment('Echidnara Ltd. v. State of Goa', [
      `1. As held in Quokkavale Mills ${sccB}, the appeal fails.`,
      '2. Nothing else.',
    ]);
  });

  afterAll(async () => {
    if (!owner) return;
    await owner.query('delete from sources where id = any($1)', [made]);
    await Promise.all([owner.end(), library.end()]);
  });

  it("writes the report's list and the text's citations, and matches only with both keys", async () => {
    const r = await buildLinks(
      citing,
      { library, storage: noStorage },
      {
        doc: doc([
          'WOMBATINE TRADERS v. UNION OF INDIA',
          'Case Law Cited',
          `Quokkavale Mills v. State of Kerala ${scrB} : ${sccB} – relied on.`,
          'List of Acts',
          'Limitation Act, 1963; Constitution of India.',
        ]),
      },
    );
    expect(r).toMatchObject({ status: 'built', frontMatter: true, citesListed: 1, citesInText: 3, acts: 2 });
    // Built, not yet matched: matching reads the whole library once.
    expect((await linksOf(citing)).filter((l) => l.kind === 'cites').every((l) => l.to_source === null)).toBe(true);
    await buildLinks(
      other,
      { library, storage: noStorage },
      {
        doc: doc(['ECHIDNARA LTD. v. STATE OF GOA', 'Case Law Reference', `${scrB} referred to Para 2`]),
      },
    );
    const m = await matchLinks(library, { fromSources: [citing, other] });
    expect(m.checked).toBe(6);

    const cites = (await linksOf(citing)).filter((l) => l.kind === 'cites');
    expect(cites.map((l) => [l.found_by, l.para_no, l.to_source === held, l.unresolved])).toEqual([
      ['code', '1', true, null], // its report numbers and "Quokkavale" in the words around it
      ['code', '2', false, 'name_differs'], // the report number of a held case, but another case's name: a misprint
      ['code', '3', false, 'not_held'],
      ['editorial', null, true, null], // the report's own entry, its name agreeing
    ]);
    expect(cites.find((l) => l.found_by === 'editorial')).toMatchObject({
      cited_name: 'Quokkavale Mills v. State of Kerala',
      printed_treatment: 'relied on',
    });
    // Cited only by its SCC number, which the held judgment does not carry: found through the numbers the first
    // judgment's report printed together. The report's older list names paragraph 2, which does not name the case.
    expect(
      (await linksOf(other))
        .filter((l) => l.kind === 'cites')
        .map((l) => [l.found_by, l.para_no, l.to_source === held, l.unresolved]),
    ).toEqual([
      ['code', '1', true, null],
      ['editorial', '2', false, 'name_differs'],
    ]);
  });

  it('links an Article to the Constitution only when the judgment ties it there, and lists the Acts', async () => {
    const applies = (await linksOf(citing)).filter((l) => l.kind === 'applies');
    const arts = applies.filter((l) => l.to_key?.startsWith('in/constitution/art/'));
    // Art. 21: the headnote (the reporter's) ties it; paragraphs 1 and 3 name it bare. Art. 59: the Limitation Act's.
    expect(arts.map((l) => [l.found_by, l.para_no, l.to_key])).toEqual([
      ['code', '1', 'in/constitution/art/21'],
      ['code', '3', 'in/constitution/art/21'],
      ['editorial', null, 'in/constitution/art/21'],
    ]);
    expect(applies.filter((l) => !l.to_key?.startsWith('in/constitution/art/')).map((l) => l.to_text)).toEqual([
      'Constitution of India',
      'Limitation Act, 1963',
    ]);
  });

  it("keeps a link the editor confirmed when the judgment's links are written again", async () => {
    await owner.query(
      `update source_links set confirmed_at = now() where from_source = $1 and found_by = 'editorial' and kind = 'cites'`,
      [citing],
    );
    await buildLinks(
      citing,
      { library, storage: noStorage },
      {
        doc: doc([
          'WOMBATINE TRADERS v. UNION OF INDIA',
          'Case Law Cited',
          `Quokkavale Mills v. State of Kerala ${scrB} : ${sccB} – relied on.`,
        ]),
      },
    );
    const editorial = (await linksOf(citing)).filter((l) => l.kind === 'cites' && l.found_by === 'editorial');
    expect(editorial).toHaveLength(1);
    expect(editorial[0]!.to_source).toBe(held);
  });

  it('lists a missing case once when rows share a report number and agree on the name, even beside a misprint', async () => {
    // Bhajan Lal's shape (2027-01-01): one row carries two SCC numbers of one series (a misprint), so the numbers
    // alone are not trusted to join it; the other row shares its SCR number. Same name: one case.
    const id = (scheme: string, normalized: string) => ({ scheme, value: normalized, normalized });
    const scr = id('scr', `1890-supp3-${n}`);
    const rows: [string, object[]][] = [
      [
        'Numbatbury State v. Bilbyvale Lal',
        [id('air', `1890-sc-${n}`), id('scc', `1890-1-${n}`), id('scc', `1890-supp1-${n}`), scr],
      ],
      ['State of Numbatbury v. Ch. Bilbyvale Lal', [id('air', `1890-sc-${n + 1}`), scr]],
    ];
    for (const [name, ids] of rows)
      await owner.query(
        `insert into source_links (college_id, from_source, to_text, kind, found_by, to_ids, cited_name, unresolved)
         values ($1, $2, $3, 'cites', 'code', $4, $3, 'not_held')`,
        [globalId, other, name, JSON.stringify(ids)],
      );
    const mine = (await missingWorks(library)).filter((w) =>
      w.ids.some((i) => i.endsWith(`-${n}`) && i.startsWith('scr:1890-supp3')),
    );
    expect(mine).toHaveLength(1);
    expect(mine[0]!.ids).toEqual(
      expect.arrayContaining([`air:1890-sc-${n}`, `air:1890-sc-${n + 1}`, `scr:1890-supp3-${n}`]),
    );
  });
});
