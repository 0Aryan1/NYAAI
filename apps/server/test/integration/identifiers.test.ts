/**
 * Citations and identifiers in one standard form (library step 7) against the real database: a judgment's citations
 * and links become normalized identifiers, its address comes from the neutral citation and each paragraph gets one
 * under it; a second run changes nothing; an address is never changed or taken from another work; a new paragraph
 * never takes an address an older one holds; an Act's address comes from its number. Made-up citations unique to
 * the run.
 */
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assignIdentifiers } from '../../src/services/ingest/identifiers.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
try {
  process.loadEnvFile(path.resolve(here, '../../../../.env'));
} catch {
  /* CI passes env directly */
}
const urls = { owner: process.env.DATABASE_URL_MIGRATE, library: process.env.DATABASE_URL_LIBRARY };

async function reachable(): Promise<boolean> {
  if (!urls.owner || !urls.library) return false;
  const c = new pg.Client({ connectionString: urls.owner, connectionTimeoutMillis: 1500 });
  try {
    await c.connect();
    return (await c.query("select to_regclass('public.duplicate_pairs') is not null as ok")).rows[0]?.ok === true;
  } catch {
    return false;
  } finally {
    await c.end().catch(() => {});
  }
}
const dbReady = await reachable();

// A year no real neutral citation has, and a number unique to the run.
const n = 100_000 + Math.floor(Math.random() * 800_000);

describe.skipIf(!dbReady)('identifiers and addresses (integration)', () => {
  let owner: pg.Pool, library: pg.Pool;
  const made: string[] = [];

  async function source(row: Record<string, unknown>, paras: { paraNo: string | null; kind?: string }[] = []) {
    const id = randomUUID();
    made.push(id);
    const all: Record<string, unknown> = {
      id,
      college_id: (await library.query('select global_college() as g')).rows[0].g,
      visibility: 'shared',
      content_hash: id,
      status: 'provisional',
      ...row,
    };
    const cols = Object.keys(all);
    await library.query(
      `insert into sources (${cols.join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')})`,
      Object.values(all),
    );
    for (const [i, p] of paras.entries()) await para(id, i + 1, p.paraNo, p.kind);
    return id;
  }
  async function para(sourceId: string, seq: number, paraNo: string | null, kind = 'paragraph') {
    await library.query(
      `insert into chunks (college_id, visibility, source_id, seq, kind, source_type, text, content_hash, para_no, opinion)
       values (global_college(), 'shared', $1, $2, $3, 'judgment', 'text', $4, $5, 'majority')`,
      [sourceId, seq, kind, `${sourceId}-${seq}`, paraNo],
    );
  }
  const unitKeys = async (id: string) =>
    (await library.query('select unit_key from chunks where source_id = $1 order by seq', [id])).rows.map(
      (r) => r.unit_key,
    );

  beforeAll(() => {
    owner = new pg.Pool({ connectionString: urls.owner, max: 1 });
    library = new pg.Pool({ connectionString: urls.library, max: 1 });
  });
  afterAll(async () => {
    if (!owner) return;
    await owner.query('delete from sources where id = any($1)', [made]);
    await Promise.all([owner.end(), library.end()]);
  });

  it('records a judgment’s citations and links, and addresses it and its paragraphs; a second run changes nothing', async () => {
    const id = await source(
      {
        type: 'judgment',
        origin: 'indian_kanoon',
        title: 'Test v. Test',
        court_level: 'supreme_court',
        citation: `AIR 1901 SC ${n}; (1901) 1 SCC ${n}`,
        url: `https://indiankanoon.org/doc/${n}/`,
      },
      [{ paraNo: null, kind: 'headnote' }, { paraNo: '1' }, { paraNo: '1' }, { paraNo: '2' }],
    );
    await library.query(
      `insert into source_copies (college_id, source_id, origin, url, storage_key, content_hash, citation, scanned, in_use)
       values (global_college(), $1, 'court_site', $2, $3, $3, $4, false, false)`,
      [id, `https://x.test/year=1901/english/1901_1_${n}_9_EN.pdf`, `${id}-c`, `[1901] 1 S.C.R. ${n}; 1901 INSC ${n}`],
    );
    const r = await assignIdentifiers(library, id);
    expect(r).toEqual({ identifiers: 6, workKey: `in/sc/1901-insc-${n}`, keyHeldBy: null, unitKeys: 4 });
    const ids = (
      await library.query(
        'select scheme, normalized, is_primary from source_identifiers where source_id = $1 order by scheme',
        [id],
      )
    ).rows;
    expect(ids).toEqual([
      { scheme: 'air', normalized: `1901-sc-${n}`, is_primary: false },
      { scheme: 'escr_path', normalized: `1901_1_${n}_9`, is_primary: false },
      { scheme: 'kanoon_tid', normalized: String(n), is_primary: false },
      { scheme: 'neutral', normalized: `1901-insc-${n}`, is_primary: true },
      { scheme: 'scc', normalized: `1901-1-${n}`, is_primary: false },
      { scheme: 'scr', normalized: `1901-1-${n}`, is_primary: false },
    ]);
    const k = `in/sc/1901-insc-${n}`;
    expect(await unitKeys(id)).toEqual([`${k}/hn/1`, `${k}/p/1`, `${k}/p/1~2`, `${k}/p/2`]);
    expect(await assignIdentifiers(library, id)).toEqual({ ...r, unitKeys: 0 });

    // A paragraph added later (a re-split) gets a free address; the older ones keep theirs.
    await para(id, 5, '1');
    await assignIdentifiers(library, id);
    expect(await unitKeys(id)).toEqual([`${k}/hn/1`, `${k}/p/1`, `${k}/p/1~2`, `${k}/p/2`, `${k}/p/1~3`]);

    // A second copy of the same case does not take the address; its identifiers are still recorded.
    const twin = await source({
      type: 'judgment',
      origin: 'indian_kanoon',
      title: 'Test v. Test',
      court_level: 'supreme_court',
      citation: `1901 INSC ${n}`,
    });
    expect(await assignIdentifiers(library, twin)).toEqual({
      identifiers: 1,
      workKey: null,
      keyHeldBy: id,
      unitKeys: 0,
    });
  });

  it('an address once given is never changed by code, even when a better identifier arrives', async () => {
    const id = await source({
      type: 'judgment',
      origin: 'indian_kanoon',
      title: 'Test v. Test',
      court_level: 'supreme_court',
      citation: `[1902] 2 SCR ${n}`,
    });
    expect((await assignIdentifiers(library, id)).workKey).toBe(`in/sc/scr/1902-2-${n}`);
    await library.query('update sources set citation = $2 where id = $1', [id, `[1902] 2 SCR ${n}; 1902 INSC ${n}`]);
    expect((await assignIdentifiers(library, id)).workKey).toBe(`in/sc/scr/1902-2-${n}`);
  });

  it('an Act is addressed by its number; without one it gets none', async () => {
    const act = await source({
      type: 'act',
      origin: 'india_code',
      title: 'Test Act',
      details: JSON.stringify({ actNo: n, actYear: 1903 }),
    });
    expect(await assignIdentifiers(library, act)).toMatchObject({ workKey: `in/act/1903-${n}`, identifiers: 1 });
    const bare = await source({ type: 'act', origin: 'india_code', title: 'Test Act' });
    expect(await assignIdentifiers(library, bare)).toMatchObject({ workKey: null, identifiers: 0 });
  });
});
