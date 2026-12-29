/**
 * Source credit and licence (migration 0027, library step 8): every work and copy takes its terms from the place it
 * came from (a mirror before its origin), filled by trigger; new terms reach every work and copy from that place
 * except a work with a permission of its own; an official copy taking over brings its own terms. Runs against the
 * real database (`pnpm db:up && pnpm db:migrate`). Changes to library_terms are made inside a transaction that is
 * rolled back, so the real terms are never left changed.
 */
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const here = path.dirname(fileURLToPath(import.meta.url));
try {
  process.loadEnvFile(path.resolve(here, '../../../.env'));
} catch {
  /* CI passes env directly */
}
const urls = { owner: process.env.DATABASE_URL_MIGRATE, library: process.env.DATABASE_URL_LIBRARY };

async function reachable(): Promise<boolean> {
  if (!urls.owner || !urls.library) return false;
  const c = new pg.Client({ connectionString: urls.owner, connectionTimeoutMillis: 1500 });
  try {
    await c.connect();
    return (await c.query("select to_regclass('public.library_terms') is not null as ok")).rows[0]?.ok === true;
  } catch {
    return false;
  } finally {
    await c.end().catch(() => {});
  }
}
const dbReady = await reachable();

const AWS = 'https://indian-supreme-court-judgments.s3.amazonaws.com/data/pdf/year=2019/english/2019_17_275_304_EN.pdf';

describe.skipIf(!dbReady)('source credit and licence', () => {
  let owner: pg.Pool, library: pg.Pool;
  const made: string[] = [];

  async function source(db: pg.Pool | pg.PoolClient, origin: string, extra: Record<string, unknown> = {}) {
    const id = randomUUID();
    made.push(id);
    const row: Record<string, unknown> = {
      id,
      college_id: (await db.query('select global_college() as g')).rows[0].g,
      visibility: 'shared',
      type: 'judgment',
      origin,
      title: `terms ${id}`,
      content_hash: id,
      ...extra,
    };
    const cols = Object.keys(row);
    return (
      await db.query(
        `insert into sources (${cols.join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')})
         returning via, licence, credit, use_scope::text`,
        Object.values(row),
      )
    ).rows[0];
  }

  beforeAll(() => {
    owner = new pg.Pool({ connectionString: urls.owner, max: 1 });
    library = new pg.Pool({ connectionString: urls.library, max: 1 });
  });
  afterAll(async () => {
    if (!owner) return;
    await owner.query('delete from sources where id = any($1)', [made]);
    await Promise.all([owner.end(), library.end()]);
  });

  it('fills a work’s terms from its mirror first, else its origin', async () => {
    expect(await source(library, 'court_site', { url: AWS })).toMatchObject({
      via: 'aws:indian-supreme-court-judgments',
      licence: 'cc-by-4.0',
      credit: expect.stringContaining('Supreme Court Reports (eSCR)'),
      use_scope: 'any',
    });
    expect(await source(library, 'court_site', { url: 'https://main.sci.gov.in/x.pdf' })).toMatchObject({
      via: null,
      licence: 'terms-not-verified',
      credit: 'Supreme Court of India',
    });
    expect(await source(library, 'law_commission', { type: 'law_commission_report' })).toMatchObject({
      // Granted to CNLU (0028), but shown as "permission pending" until its exact credit wording is recorded.
      licence: 'permission-granted-credit-pending',
      credit: 'Law Commission of India',
      use_scope: 'testing_only',
    });
    // An explicit value wins.
    expect(
      await source(library, 'law_commission', { type: 'law_commission_report', use_scope: 'blocked' }),
    ).toMatchObject({
      use_scope: 'blocked',
    });
  });

  it('fills a copy’s terms too, with what may be stored and adapted and where the terms were read', async () => {
    await source(library, 'indian_kanoon', { url: 'https://indiankanoon.org/doc/1/' });
    const sid = made.at(-1)!;
    const c = await library.query(
      `insert into source_copies (college_id, source_id, origin, url, storage_key, content_hash, scanned, in_use)
       values (global_college(), $1, 'court_site', $2, $3, $3, false, false)
       returning via, licence, use_scope::text, may_store, may_adapt, licence_evidence, licence_checked_at is not null as checked`,
      [sid, AWS, `${sid}-copy`],
    );
    expect(c.rows[0]).toMatchObject({
      via: 'aws:indian-supreme-court-judgments',
      licence: 'cc-by-4.0',
      use_scope: 'any',
      may_store: true,
      may_adapt: true,
      licence_evidence: expect.stringContaining('AWS Open Data'),
      checked: true,
    });
  });

  it('an official copy taking over brings its terms', async () => {
    const id = randomUUID();
    made.push(id);
    await library.query(
      `insert into sources (id, college_id, visibility, type, origin, title, content_hash, url)
       values ($1::uuid, global_college(), 'shared', 'judgment', 'indian_kanoon', 'x', $1::text, 'https://indiankanoon.org/doc/2/')`,
      [id],
    );
    const r = await library.query(
      "update sources set origin = 'court_site', url = $2 where id = $1 returning via, licence, use_scope::text",
      [id, AWS],
    );
    expect(r.rows[0]).toEqual({ via: 'aws:indian-supreme-court-judgments', licence: 'cc-by-4.0', use_scope: 'any' });
  });

  it('a permission for a place reaches its works, except one with a permission of its own (rolled back)', async () => {
    const c = await library.connect();
    try {
      await c.query('begin');
      const a = randomUUID(),
        b = randomUUID();
      for (const id of [a, b])
        await c.query(
          `insert into sources (id, college_id, visibility, type, origin, title, content_hash)
           values ($1::uuid, global_college(), 'shared', 'law_commission_report', 'law_commission', 'r', $1::text)`,
          [id],
        );
      await c.query(
        "update sources set permission_ref = 'Letter of 2027-01-05', licence = 'permission-granted', use_scope = 'any' where id = $1",
        [b],
      );
      await c.query(
        "update library_terms set licence = 'permission-granted', use_scope = 'any', permission_ref = 'Email of 2027-02-01' where key = 'law_commission'",
      );
      const rows = (
        await c.query('select id, licence, use_scope::text, permission_ref from sources where id = any($1)', [[a, b]])
      ).rows;
      expect(rows.find((r) => r.id === a)).toMatchObject({
        licence: 'permission-granted',
        use_scope: 'any',
        permission_ref: null,
      });
      expect(rows.find((r) => r.id === b)).toMatchObject({ permission_ref: 'Letter of 2027-01-05' });
      await c.query("update library_terms set use_scope = 'blocked' where key = 'law_commission'");
      const after = (await c.query('select id, use_scope::text from sources where id = any($1)', [[a, b]])).rows;
      expect(after.find((r) => r.id === a)?.use_scope).toBe('blocked');
      expect(after.find((r) => r.id === b)?.use_scope).toBe('any');
    } finally {
      await c.query('rollback');
      c.release();
    }
    expect(
      (await owner.query("select use_scope::text from library_terms where key = 'law_commission'")).rows[0].use_scope,
    ).toBe('testing_only');
  });

  it('every work and copy in the library has its terms', async () => {
    const r = await owner.query(
      `select (select count(*)::int from sources where licence is null and visibility = 'shared') as works,
              (select count(*)::int from source_copies where licence is null) as copies`,
    );
    expect(r.rows[0]).toEqual({ works: 0, copies: 0 });
  });
});
