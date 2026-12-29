/**
 * The duplicate check across the library (library step 6, migration 0026) against the real database: each signal
 * finds its pair, the better copy is kept and the other is asked about, a second sweep adds nothing, the editor's
 * "different" is never asked again, and a teacher's own upload is never compared. Uses made-up names unique to the
 * run; the real library's own pairs are ignored by filtering on this run's ids.
 */
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '@nyaai/db';
import { checkDuplicates, findDuplicates, type DuplicatePair } from '../../src/services/ingest/duplicates.ts';
import { answerSameCase } from '../../src/services/review/index.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
try {
  process.loadEnvFile(path.resolve(here, '../../../../.env'));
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
    return (await c.query("select to_regclass('public.duplicate_pairs') is not null as ok")).rows[0]?.ok === true;
  } catch {
    return false;
  } finally {
    await c.end().catch(() => {});
  }
}
const dbReady = await reachable();

/** Letters only, unique to this run, so made-up names never match the real library. */
const w = Array.from({ length: 10 }, () => String.fromCharCode(97 + Math.floor(Math.random() * 26))).join('');
const para = (n: number) =>
  `${n}. The ${w} company's articles were amended at the meeting of ${n} March, and the question is whether the minority could be bound by the change.`;

describe.skipIf(!dbReady)('the duplicate check across the library (integration)', () => {
  let owner: pg.Pool, app: pg.Pool, library: pg.Pool;
  let globalId = '';
  const made: string[] = [];
  const X = randomUUID(),
    E = randomUUID();

  async function source(extra: Record<string, unknown>, paragraphs: string[] = []) {
    const id = randomUUID();
    made.push(id);
    const row: Record<string, unknown> = {
      id,
      college_id: globalId,
      visibility: 'shared',
      content_hash: id,
      status: 'provisional',
      ...extra,
    };
    const cols = Object.keys(row);
    await library.query(
      `insert into sources (${cols.join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')})`,
      Object.values(row),
    );
    for (const [i, text] of paragraphs.entries())
      await library.query(
        `insert into chunks (college_id, visibility, source_id, seq, kind, source_type, text, content_hash)
         values ($1, 'shared', $2, $3, 'paragraph', $4, $5, $6)`,
        [globalId, id, i + 1, row.type, text, `${id}-${i}`],
      );
    return id;
  }
  const judgment = (title: string, extra: Record<string, unknown> = {}, paragraphs: string[] = []) =>
    source({ type: 'judgment', origin: 'indian_kanoon', title, court_level: 'supreme_court', ...extra }, paragraphs);
  const ours = (pairs: DuplicatePair[]) => pairs.filter((p) => made.includes(p.keepId) && made.includes(p.otherId));

  beforeAll(async () => {
    owner = new pg.Pool({ connectionString: urls.owner, max: 2 });
    app = new pg.Pool({ connectionString: urls.app, max: 1 });
    library = new pg.Pool({ connectionString: urls.library, max: 1 });
    await owner.query(
      "insert into colleges (name, slug, is_global) values ('Shared library', 'global', true) on conflict do nothing",
    );
    globalId = (await owner.query('select id from colleges where is_global')).rows[0].id;
    await owner.query('insert into colleges (id, name, slug) values ($1, $2, $2)', [X, `dup-${X}`]);
    await owner.query(
      "insert into users (id, college_id, email, name, role) values ($1::uuid, $2, $1::text || '@x.test', 'E', 'library_editor')",
      [E, X],
    );
  });

  afterAll(async () => {
    if (!owner) return;
    await owner.query('delete from sources where id = any($1)', [made]);
    await owner.query('delete from users where college_id = $1', [X]);
    await owner.query('delete from colleges where id = $1', [X]);
    await Promise.all([owner.end(), app.end(), library.end()]);
  });

  it('finds one judgment filed under two names by its paragraphs, not by its headings', async () => {
    const text = [1, 2, 3, 4].map(para);
    const a = await judgment(`Alder ${w} v. State`, { decided_on: '2019-04-24' }, ['ORDER', ...text]);
    const b = await judgment(`Birch ${w} v. Municipal Corporation`, { decided_on: '2019-04-24' }, [
      'JUDGMENT',
      ...text.map((t) => t.toUpperCase().replace(/ /g, '  ')),
    ]);
    // Shares one long paragraph only: not enough.
    const c = await judgment(`Cedar ${w} v. Union`, { decided_on: '2019-04-24' }, [
      text[0]!,
      ...[5, 6, 7].map((n) => para(n).replace(w, 'other')),
    ]);
    const pairs = ours(await findDuplicates(library, { sourceId: b }));
    expect(pairs).toEqual([{ keepId: a, otherId: b, signals: ['same_text'], overlap: 1 }]);
    expect(ours(await findDuplicates(library, { sourceId: c }))).toEqual([]);
  });

  it('finds the same case by its law-report citation and by parties and date, however each is written', async () => {
    const a = await judgment(`Dogwood ${w} v. State Of Maharashtra`, {
      decided_on: '1984-07-17',
      citation: 'AIR1984SC1622; [1985]1SCR88',
    });
    const b = await judgment(`Dogwood ${w} v. State Of Maharashtra`, {
      decided_on: '1984-07-17',
      citation: '1984 AIR 1622',
    });
    const pairs = ours(await findDuplicates(library, { sourceId: a }));
    expect(pairs).toEqual([{ keepId: a, otherId: b, signals: ['same_citation', 'same_parties_date'], overlap: null }]);
  });

  it('finds an Act loaded twice and a second Constitution, but not the same name in another year', async () => {
    const a = await source({
      type: 'act',
      origin: 'india_code',
      title: `The ${w} Act, 2013`,
      act_name: `The ${w} Act, 2013`,
      act_year: 2013,
    });
    const b = await source({
      type: 'act',
      origin: 'india_code',
      title: `${w} Act 2013`,
      act_name: `${w} Act`,
      act_year: 2013,
    });
    const c = await source({
      type: 'act',
      origin: 'india_code',
      title: `The ${w} Act, 1956`,
      act_name: `The ${w} Act, 1956`,
      act_year: 1956,
    });
    expect(ours(await findDuplicates(library, { sourceId: a }))).toEqual([
      { keepId: a, otherId: b, signals: ['same_act'], overlap: null },
    ]);
    expect(ours(await findDuplicates(library, { sourceId: c }))).toEqual([]);
    // Every Constitution is compared with every other one: its versions are units of one work.
    const k = (
      await library.query(
        "select id from sources where type = 'constitution' and status not in ('retired', 'processing') limit 1",
      )
    ).rows[0]?.id;
    if (k) {
      const second = await source({ type: 'constitution', origin: 'legislative_dept', title: `Constitution ${w}` });
      const found = (await findDuplicates(library, { sourceId: second })).find((p) =>
        [p.keepId, p.otherId].includes(second),
      );
      expect(found?.signals).toEqual(['same_act']);
    }
  });

  it('keeps the better copy, asks about the other once, and never asks again after the editor\'s "different"', async () => {
    const text = [11, 12, 13].map(para);
    const kanoon = await judgment(`Elm ${w} v. Union`, { decided_on: '2001-01-01' }, text);
    const official = await judgment(
      `Elm ${w} v. Union`,
      { decided_on: '2001-01-01', origin: 'court_site', status: 'live' },
      text,
    );

    const first = await checkDuplicates(library, { sourceId: kanoon });
    expect(ours(first.pairs)).toEqual([
      { keepId: official, otherId: kanoon, signals: ['same_parties_date', 'same_text'], overlap: 1 },
    ]);
    expect(first.asked).toBe(1);
    const asked = await owner.query('select maybe_same_as from sources where id = $1', [kanoon]);
    expect(asked.rows[0].maybe_same_as).toBe(official);

    const again = await checkDuplicates(library, { sourceId: kanoon });
    expect([again.added, again.updated, again.asked]).toEqual([0, 0, 0]);

    // The editor: "different case, keep both". Her answer is kept, and the next sweep does not ask again.
    await withTenant(app, { userId: E, collegeId: X, role: 'library_editor' }, (c) => answerSameCase(c, kanoon, false));
    const pair = await owner.query(
      'select verdict, decided_by from duplicate_pairs where keep_id = $1 and other_id = $2',
      [official, kanoon],
    );
    expect(pair.rows).toEqual([{ verdict: 'different', decided_by: E }]);
    const later = await checkDuplicates(library, { sourceId: kanoon });
    expect([later.answered, later.asked]).toEqual([1, 0]);
    expect((await owner.query('select maybe_same_as from sources where id = $1', [kanoon])).rows[0].maybe_same_as).toBe(
      null,
    );
  });

  it("never compares a teacher's own upload, a removed source or a half-loaded one", async () => {
    const text = [21, 22, 23].map(para);
    const a = await judgment(`Fir ${w} v. State`, { decided_on: '2005-05-05' }, text);
    await judgment(`Fir ${w} v. State`, { decided_on: '2005-05-05', visibility: 'private' }, text).catch(() => null);
    await judgment(`Fir ${w} v. State`, { decided_on: '2005-05-05', status: 'retired' }, text);
    await judgment(`Fir ${w} v. State`, { decided_on: '2005-05-05', status: 'processing' }, text);
    expect(ours(await findDuplicates(library, { sourceId: a }))).toEqual([]);
  });

  it('only the library editor reads and answers pairs; a teacher sees none', async () => {
    const seen = await withTenant(app, { userId: E, collegeId: X, role: 'teacher' }, (c) =>
      c.query('select count(*)::int n from duplicate_pairs'),
    );
    expect(seen.rows[0].n).toBe(0);
  });
});
