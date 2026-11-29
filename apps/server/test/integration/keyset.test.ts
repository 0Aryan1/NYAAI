/**
 * Keyset pages against Postgres: walking every page of rows with ties and mixed directions gives each row once, in
 * order; a row added between two pages neither repeats nor shifts the rows already shown; timestamps keep their
 * microseconds through the cursor. Uses a temporary table only.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { keyColumns, keysetFrom, keysetOf, keysetSql, type KeysetPage, type SortKey } from '../../src/lib/page.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
try {
  process.loadEnvFile(path.resolve(here, '../../../../.env'));
} catch {
  /* CI passes env directly */
}

async function stackUp(): Promise<boolean> {
  if (!process.env.DATABASE_URL_MIGRATE) return false;
  const c = new pg.Client({ connectionString: process.env.DATABASE_URL_MIGRATE, connectionTimeoutMillis: 1500 });
  try {
    await c.connect();
    return true;
  } catch {
    return false;
  } finally {
    await c.end().catch(() => {});
  }
}
const up = await stackUp();

const ORDER: SortKey[] = [
  { expr: 'teachers', dir: 'desc' },
  { expr: 'at', dir: 'asc' },
  { expr: 'id', dir: 'desc' },
];

describe.skipIf(!up)('keyset pages (integration)', () => {
  let c: pg.Client;

  beforeAll(async () => {
    c = new pg.Client({ connectionString: process.env.DATABASE_URL_MIGRATE });
    await c.connect();
    await c.query('create temporary table t (id int primary key, teachers int not null, at timestamptz not null)');
    // Ties on teachers and on time; times that differ only in microseconds.
    await c.query(`insert into t (id, teachers, at) select g, g % 3, timestamptz '2026-01-01 00:00:00' + (g % 4) * interval '1 microsecond'
                     from generate_series(1, 23) g`);
  });

  afterAll(async () => {
    await c?.end();
  });

  const page = async (p: KeysetPage) => {
    const k = keysetSql(ORDER, p, 1);
    const rows = (
      await c.query<{ id: number }>(`select id${keyColumns(ORDER)} from t where ${k.where}${k.tail}`, k.params)
    ).rows;
    return keysetOf(rows, p, ORDER);
  };

  it('walks every page once each, in order, whatever the page size', async () => {
    const all = (await c.query<{ id: number }>('select id from t order by teachers desc, at asc, id desc')).rows.map(
      (r) => r.id,
    );
    for (const limit of [1, 2, 5, 23, 50]) {
      const seen: number[] = [];
      let cursor: string | null = null;
      do {
        const p = await page(keysetFrom(cursor ? { cursor, limit } : { limit }, { default: 50, max: 100 }));
        seen.push(...p.rows.map((r) => r.id));
        cursor = p.nextCursor;
      } while (cursor);
      expect(seen).toEqual(all);
    }
  });

  it('a row added between two pages neither repeats nor shifts the rows shown', async () => {
    const first = await page({ limit: 5, after: null });
    // A new row that sorts before everything already shown.
    await c.query("insert into t (id, teachers, at) values (100, 9, '2025-01-01')");
    const second = await page(keysetFrom({ cursor: first.nextCursor, limit: 5 }, { default: 50, max: 100 }));
    const ids = [...first.rows, ...second.rows].map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).not.toContain(100);
  });
});
