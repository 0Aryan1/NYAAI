/**
 * How well the meaning-search catalogue finds the nearest paragraphs (`pnpm library vector-eval`; migration 0036).
 *
 * The catalogue (HNSW, built at half precision) is a shortcut: it does not compare a question with every paragraph.
 * For each test question the exact answer is worked out the slow way, from the full-precision fingerprints the column
 * keeps, and the catalogue is scored against it: of the true 50 (and 10) nearest paragraphs, how many it returned.
 * Questions are paragraphs of the library itself (free) and, unless left out, the questions of the retrieval eval sets
 * (embedded as queries: a few thousand Voyage tokens). Run it after every large load: the shortcut has more to search
 * as the library grows, and a drop shows here before it shows in answers. Changes nothing.
 */
import type pg from 'pg';
import type { Voyage } from '../voyage/index.ts';
import { toVector } from '../voyage/index.ts';
import { halfDistance } from './index.ts';

export interface VectorEvalRow {
  kind: 'paragraph' | 'question';
  questions: number;
  /** Share of the exact 50 / 10 nearest that the catalogue returned. */
  recall50: number;
  recall10: number;
  catalogueMs: number;
  exactMs: number;
}

export interface VectorEvalResult {
  paragraphs: number;
  catalogueBytes: number;
  rows: VectorEvalRow[];
}

const K = 50;
/** The settings search runs with (services/search), so the catalogue is scored as it is used. */
const SEARCH_SETTINGS = [
  'set local hnsw.ef_search = 100',
  "set local hnsw.iterative_scan = 'relaxed_order'",
  'set local hnsw.max_scan_tuples = 20000',
];
const EXACT_SETTINGS = ['set local enable_indexscan = off', 'set local enable_bitmapscan = off'];

async function nearest(
  db: pg.Pool,
  orderBy: string,
  vector: string,
  settings: string[],
  self: string | null,
  within: string[] | null,
): Promise<{ ids: string[]; ms: number }> {
  const client = await db.connect();
  try {
    await client.query('begin');
    for (const s of settings) await client.query(s);
    const t = performance.now();
    const r = await client.query<{ id: string }>(
      `select c.id from chunks c where c.embedding is not null and ($2::uuid[] is null or c.source_id = any($2))
        order by ${orderBy} limit ${K + 1}`,
      [vector, within],
    );
    const ms = performance.now() - t;
    await client.query('commit');
    return {
      ids: r.rows
        .map((x) => x.id)
        .filter((id) => id !== self)
        .slice(0, K),
      ms,
    };
  } finally {
    client.release();
  }
}

const share = (got: string[], truth: string[], k: number) => {
  const want = new Set(truth.slice(0, k));
  return want.size ? got.slice(0, k).filter((x) => want.has(x)).length / want.size : 1;
};

export async function vectorEval(
  db: pg.Pool,
  /**
   * `within`: only these sources, for the sample, the exact answer and the catalogue's (a test that should not take
   * longer as the library grows; the exact answer over the whole library reads every fingerprint).
   */
  opts: { paragraphs: number; questions: string[]; voyage: Voyage | null; within?: string[] },
): Promise<VectorEvalResult> {
  const within = opts.within ?? null;
  const sample = (
    await db.query<{ id: string; v: string }>(
      // A fixed sample (by id hash), so two runs on the same library ask the same questions.
      `select id, embedding::text as v from chunks
        where embedding is not null and ($2::uuid[] is null or source_id = any($2))
        order by md5(id::text) limit $1`,
      [opts.paragraphs, within],
    )
  ).rows.map((r) => ({ kind: 'paragraph' as const, self: r.id as string | null, v: r.v }));
  const asked =
    opts.voyage && opts.questions.length
      ? (await opts.voyage.embed(opts.questions, 'query', 'eval.vector')).map((v) => ({
          kind: 'question' as const,
          self: null,
          v: toVector(v),
        }))
      : [];

  const rows: VectorEvalRow[] = [];
  for (const kind of ['paragraph', 'question'] as const) {
    const items = [...sample, ...asked].filter((i) => i.kind === kind);
    if (!items.length) continue;
    const sum = { recall50: 0, recall10: 0, catalogueMs: 0, exactMs: 0 };
    for (const item of items) {
      const exact = await nearest(db, 'c.embedding <=> $1::vector', item.v, EXACT_SETTINGS, item.self, within);
      const cat = await nearest(db, halfDistance('$1::vector'), item.v, SEARCH_SETTINGS, item.self, within);
      sum.recall50 += share(cat.ids, exact.ids, 50);
      sum.recall10 += share(cat.ids, exact.ids, 10);
      sum.catalogueMs += cat.ms;
      sum.exactMs += exact.ms;
    }
    const n = items.length;
    rows.push({
      kind,
      questions: n,
      recall50: sum.recall50 / n,
      recall10: sum.recall10 / n,
      catalogueMs: sum.catalogueMs / n,
      exactMs: sum.exactMs / n,
    });
  }
  const stats = (
    await db.query<{ n: string; bytes: string }>(
      `select (select count(*) from chunks where embedding is not null) as n,
              coalesce((select pg_relation_size(indexrelid) from pg_index i join pg_class c on c.oid = i.indexrelid
                         where c.relname = 'chunks_embedding_half_hnsw'), 0) as bytes`,
    )
  ).rows[0]!;
  return { paragraphs: Number(stats.n), catalogueBytes: Number(stats.bytes), rows };
}
