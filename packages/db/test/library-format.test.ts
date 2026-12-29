/**
 * The library's standard format (migrations 0024–0025, docs/library-format.md): the triggers fill authority, scope,
 * text kind, a judgment's main date and a judgment unit's part when the writer leaves them out, follow the fields they
 * come from, and never override an explicit value; the new tables are read by signed-in users and written only by the
 * ingestion role. Runs against the real database (`pnpm db:up && pnpm db:migrate`).
 */
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '../src/index.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
try {
  process.loadEnvFile(path.resolve(here, '../../../.env'));
} catch {
  /* CI passes env directly */
}
const urls = {
  owner: process.env.DATABASE_URL_MIGRATE,
  app: process.env.DATABASE_URL,
  library: process.env.DATABASE_URL_LIBRARY,
};

async function reachable(): Promise<boolean> {
  if (!urls.owner || !urls.app || !urls.library) return false;
  const c = new pg.Client({ connectionString: urls.owner, connectionTimeoutMillis: 1500 });
  try {
    await c.connect();
    const r = await c.query("select to_regclass('public.source_identifiers') is not null as ok");
    return r.rows[0]?.ok === true;
  } catch {
    return false;
  } finally {
    await c.end().catch(() => {});
  }
}
const dbReady = await reachable();

describe.skipIf(!dbReady)('library standard format', () => {
  let owner: pg.Pool, app: pg.Pool, library: pg.Pool;
  let globalId = '';
  const made: string[] = [];
  const X = randomUUID(),
    T = randomUUID();

  /** Inserts a shared source with only today's columns, as every existing writer does, and returns its row. */
  async function source(type: string, origin: string, extra: Record<string, unknown> = {}) {
    const id = randomUUID();
    made.push(id);
    const cols = ['id', 'college_id', 'visibility', 'type', 'origin', 'title', 'content_hash', ...Object.keys(extra)];
    const vals = [id, globalId, 'shared', type, origin, `${type} ${id}`, id, ...Object.values(extra)];
    const r = await library.query(
      `insert into sources (${cols.join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')}) returning *`,
      vals,
    );
    return r.rows[0];
  }

  beforeAll(async () => {
    owner = new pg.Pool({ connectionString: urls.owner, max: 2 });
    app = new pg.Pool({ connectionString: urls.app, max: 1 });
    library = new pg.Pool({ connectionString: urls.library, max: 1 });
    await owner.query(
      "insert into colleges (name, slug, is_global) values ('Shared library', 'global', true) on conflict do nothing",
    );
    globalId = (await owner.query('select id from colleges where is_global')).rows[0].id;
    await owner.query('insert into colleges (id, name, slug) values ($1, $2, $2)', [X, `fmt-${X}`]);
    await owner.query(
      "insert into users (id, college_id, email, name, role) values ($1::uuid, $2, $1::text || '@x.test', 'T', 'teacher')",
      [T, X],
    );
  });

  afterAll(async () => {
    if (!owner) return;
    await owner.query('delete from sources where id = any($1)', [made]);
    await owner.query('delete from ingest_runs where adapter = $1', ['format-test']);
    await owner.query('delete from users where college_id = $1', [X]);
    await owner.query('delete from colleges where id = $1', [X]);
    await Promise.all([owner.end(), app.end(), library.end()]);
  });

  it('fills what each kind of work may prove', async () => {
    const cases: [string, string, Record<string, unknown>, string][] = [
      ['act', 'india_code', {}, 'law'],
      ['amending_act', 'ibbi', {}, 'law'],
      ['circular', 'mca', {}, 'guidance'],
      ['judgment', 'escr', { court_level: 'supreme_court' }, 'binding_precedent'],
      ['judgment', 'ecourts', { court_level: 'high_court' }, 'precedent'],
      ['judgment', 'nclat', { court_level: 'tribunal' }, 'precedent'],
      ['judgment', 'upload', { court_level: 'foreign', jurisdiction: 'UK' }, 'foreign_precedent'],
      ['debate', 'lok_sabha', {}, 'interpretive_aid'],
      ['law_commission_report', 'law_commission', {}, 'interpretive_aid'],
      ['paper', 'publisher', {}, 'opinion'],
      ['news', 'perplexity', {}, 'not_evidence'],
    ];
    for (const [type, origin, extra, authority] of cases) {
      expect((await source(type, origin, extra)).authority, `${type} from ${origin}`).toBe(authority);
    }
  });

  it('marks material that needs permission as testing only, and the rest as usable', async () => {
    expect((await source('law_commission_report', 'law_commission')).use_scope).toBe('testing_only');
    expect((await source('debate', 'lok_sabha')).use_scope).toBe('testing_only');
    expect((await source('paper', 'publisher')).use_scope).toBe('testing_only');
    expect((await source('judgment', 'escr')).use_scope).toBe('any');
  });

  it('records how the text was made, and follows a change to a scan', async () => {
    expect((await source('judgment', 'indian_kanoon')).text_origin).toBe('html');
    const s = await source('judgment', 'court_site', { scanned: true });
    expect(s.text_origin).toBe('official_text_layer');
    const r = await library.query('update sources set scanned = false where id = $1 returning text_origin', [s.id]);
    expect(r.rows[0].text_origin).toBe('born_digital');
  });

  it('dates a judgment by its decision and keeps the date in step', async () => {
    const s = await source('judgment', 'escr', { decided_on: '2024-09-25' });
    expect(s.date_kind).toBe('decided');
    const d = await library.query('select dated_on::text as d from sources where id = $1', [s.id]);
    expect(d.rows[0].d).toBe('2024-09-25');
    const r = await library.query(
      "update sources set decided_on = '2024-10-01' where id = $1 returning dated_on::text as d",
      [s.id],
    );
    expect(r.rows[0].d).toBe('2024-10-01');
  });

  it('never overrides an explicit value, and follows a court change otherwise', async () => {
    const s = await source('judgment', 'escr', { court_level: 'high_court', authority: 'binding_precedent' });
    expect(s.authority).toBe('binding_precedent');
    const t = await source('judgment', 'indian_kanoon', { court_level: 'high_court' });
    const r = await library.query(
      "update sources set court_level = 'supreme_court' where id = $1 returning authority",
      [t.id],
    );
    expect(r.rows[0].authority).toBe('binding_precedent');
  });

  it('labels a judgment unit as the court’s words, the editors’ or the record', async () => {
    const s = await source('judgment', 'escr');
    const parts: Record<string, string> = {};
    for (const [i, kind] of ['paragraph', 'headnote', 'record'].entries()) {
      const r = await library.query(
        `insert into chunks (college_id, visibility, source_id, seq, kind, source_type, text, content_hash)
         values ($1, 'shared', $2, $3, $4, 'judgment', $4, $4) returning part`,
        [globalId, s.id, i, kind],
      );
      parts[kind] = r.rows[0].part;
    }
    expect(parts).toEqual({ paragraph: 'judgment', headnote: 'editorial', record: 'record' });
  });

  it('lets signed-in users read identifiers and links but only the ingestion role write them', async () => {
    const a = await source('judgment', 'escr');
    const b = await source('judgment', 'escr');
    const run = await library.query(
      "insert into ingest_runs (adapter, adapter_version) values ('format-test', '1') returning id",
    );
    await library.query(
      `insert into source_identifiers (college_id, source_id, scheme, value, normalized, is_primary)
       values ($1, $2, 'neutral', '2024 INSC 735', '2024insc735', true)`,
      [globalId, a.id],
    );
    await library.query(
      `insert into source_links (college_id, from_source, to_source, to_text, kind, printed_treatment, found_by)
       values ($1, $2, $3, '[1955] 1 S.C.R. 481', 'cites', 'referred to', 'editorial')`,
      [globalId, a.id, b.id],
    );
    await library.query('update sources set load_run_id = $1 where id = $2', [run.rows[0].id, a.id]);

    const teacher = { userId: T, collegeId: X, role: 'teacher' as const };
    const seen = await withTenant(app, teacher, async (c) => ({
      ids: (await c.query('select value from source_identifiers where source_id = $1', [a.id])).rows,
      links: (await c.query('select kind from source_links where from_source = $1', [a.id])).rows,
      runs: (await c.query("select id from ingest_runs where adapter = 'format-test'")).rows,
    }));
    expect(seen.ids).toEqual([{ value: '2024 INSC 735' }]);
    expect(seen.links).toEqual([{ kind: 'cites' }]);
    expect(seen.runs).toEqual([]); // loads are for the editor
    await expect(
      withTenant(app, teacher, (c) =>
        c.query(
          `insert into source_identifiers (college_id, source_id, scheme, value, normalized)
           values ($1, $2, 'scr', 'x', 'x')`,
          [globalId, a.id],
        ),
      ),
    ).rejects.toThrow();
  });

  it('lets the owner read official copies, so the library copy carries them', async () => {
    const n = (await owner.query('select count(*)::int n from source_copies')).rows[0].n;
    const all = (await library.query('select count(*)::int n from source_copies')).rows[0].n;
    expect(n).toBe(all);
  });
});
