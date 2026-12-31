/**
 * The meaning-search catalogue is used (migration 0036). It is built on `embedding::halfvec(1024)`, and Postgres uses
 * it only for an ORDER BY with exactly that expression: a search written any other way still works but reads every
 * paragraph, silently, and gets slower as the library grows. This test fails instead. And `vectorEval` scores the
 * catalogue against the exact answer without changing anything.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { halfDistance } from '../../src/services/search/index.ts';
import { vectorEval } from '../../src/services/search/vector-eval.ts';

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
    return (await c.query("select to_regclass('public.chunks') is not null as ok")).rows[0]?.ok === true;
  } catch {
    return false;
  } finally {
    await c.end().catch(() => {});
  }
}
const up = await stackUp();

describe.skipIf(!up)('the meaning-search catalogue (integration)', () => {
  let owner: pg.Pool;
  beforeAll(() => {
    owner = new pg.Pool({ connectionString: process.env.DATABASE_URL_MIGRATE, max: 2 });
  });
  afterAll(async () => {
    await owner?.end();
  });

  it("is used by search's distance expression", async () => {
    const zero = `[${Array.from({ length: 1024 }, (_, i) => (i === 0 ? 1 : 0)).join(',')}]`;
    const c = await owner.connect();
    try {
      await c.query('begin');
      // As if the library were large: the planner must prefer the catalogue whenever it can use it.
      await c.query('set local enable_seqscan = off');
      const plan = (
        await c.query<{ 'QUERY PLAN': string }>(
          `explain select c.id from chunks c where c.embedding is not null order by ${halfDistance('$1::vector')} limit 50`,
          [zero],
        )
      ).rows
        .map((r) => r['QUERY PLAN'])
        .join('\n');
      await c.query('rollback');
      expect(plan).toContain('chunks_embedding_half_hnsw');
    } finally {
      c.release();
    }
  });

  it('scores the catalogue against the exact answer, changing nothing', async () => {
    // One judgment's paragraphs: the exact answer over the whole library reads every fingerprint (minutes at 260,000).
    const one = (
      await owner.query<{ source_id: string }>('select source_id from chunks where embedding is not null limit 1')
    ).rows.map((x) => x.source_id);
    const r = await vectorEval(owner, { paragraphs: 5, questions: [], voyage: null, within: one });
    expect(r.paragraphs).toBeGreaterThanOrEqual(0);
    for (const row of r.rows) {
      expect(row.kind).toBe('paragraph');
      expect(row.recall10).toBeGreaterThanOrEqual(0);
      expect(row.recall10).toBeLessThanOrEqual(1);
    }
    if (r.paragraphs) expect(r.catalogueBytes).toBeGreaterThan(0);
  });
});
