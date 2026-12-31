/**
 * The logbook of loads (library step 12, migration 0031) against the real database: a run records each item's
 * result, works, cost and error; one failure does not stop the others, but failures in a row with the same error
 * stop the run and leave the rest to retry; a retry loads only the failed and unstarted items, as a new run; a run
 * not heard from for 30 minutes shows as stopped; the quality summary counts what the run wrote. Nothing is billed.
 */
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { UsageRow } from '../../src/services/usage/index.ts';
import { listRuns, retryRun, runLoad, type ItemHandler } from '../../src/services/ingest/runs.ts';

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
    return (await c.query("select to_regclass('public.ingest_run_items') is not null as ok")).rows[0]?.ok === true;
  } catch {
    return false;
  } finally {
    await c.end().catch(() => {});
  }
}
const dbReady = await reachable();

describe.skipIf(!dbReady)('the logbook of loads (integration)', () => {
  let owner: pg.Pool, library: pg.Pool;
  const made: string[] = [];
  const adapter = `test_${randomUUID().slice(0, 8)}`;
  const billed: UsageRow[] = [];
  const usage = async (u: UsageRow) => void billed.push(u);

  /** A judgment with two paragraphs, one still "not sure". */
  async function judgment(): Promise<string> {
    const id = randomUUID();
    made.push(id);
    await library.query(
      `insert into sources (id, college_id, visibility, type, origin, title, content_hash, status, court_level)
       values ($1::uuid, global_college(), 'shared', 'judgment', 'indian_kanoon', 'Run Test v. State', $1::text, 'provisional', 'supreme_court')`,
      [id],
    );
    for (const [i, role] of [
      [1, 'facts'],
      [2, 'unknown'],
    ] as const)
      await library.query(
        `insert into chunks (college_id, visibility, source_id, seq, kind, source_type, text, content_hash, para_no, opinion, para_role)
         values (global_college(), 'shared', $1, $2, 'paragraph', 'judgment', $3, $4, $5, 'majority', $6)`,
        [id, i, `Paragraph ${i}.`, `${id}-${i}`, String(i), role],
      );
    return id;
  }

  beforeAll(() => {
    owner = new pg.Pool({ connectionString: urls.owner, max: 1 });
    library = new pg.Pool({ connectionString: urls.library, max: 1 });
  });
  afterAll(async () => {
    if (!owner) return;
    await owner.query('delete from ingest_runs where adapter = $1', [adapter]);
    await owner.query('delete from sources where id = any($1)', [made]);
    await Promise.all([owner.end(), library.end()]);
  });

  it('records each item, its works, cost and error, and what the run wrote', async () => {
    const work = await judgment();
    const handler: ItemHandler<{ n: number }> = async ({ n }, ctx) => {
      if (n === 1) {
        await ctx.usage({ provider: 'anthropic', purpose: 'test', costMicroUsd: 1200 });
        await ctx.usage({ provider: 'voyage', purpose: 'test', costMicroUsd: 34 });
        return { outcome: 'loaded', sourceIds: [work, null], detail: 'two paragraphs' };
      }
      if (n === 2) return { outcome: 'already_held', skipped: true };
      throw Object.assign(new Error('the site said no'), { status: 503 });
    };
    const s = await runLoad(
      library,
      { adapter, version: '1', args: { why: 'test' } },
      [1, 2, 3].map((n) => ({ key: `item:${n}`, input: { n } })),
      handler,
      { usage },
    );
    expect(s.status).toBe('partial');
    expect(s.counts).toMatchObject({ items: 3, done: 1, skipped: 1, failed: 1, pending: 0 });
    expect(s.counts.outcomes).toEqual({ loaded: 1, already_held: 1 });
    expect(s.costMicroUsd).toBe(1234);
    expect(billed.map((u) => u.costMicroUsd)).toEqual([1200, 34]); // the calls are still logged in usage
    expect(s.errors).toEqual([{ key: 'item:3', code: 'HTTP_503', message: 'the site said no' }]);
    expect(s.quality).toMatchObject({
      works: 1,
      byStatus: { provisional: 1 },
      units: 2,
      paragraphs: 2,
      paragraphsNotSure: 1,
      unitsNotEmbedded: 2,
    });

    const items = (
      await library.query(
        'select key, status, outcome, detail, source_ids, cost_micro_usd::int as cost from ingest_run_items where run_id = $1 order by seq',
        [s.runId],
      )
    ).rows;
    expect(items).toEqual([
      { key: 'item:1', status: 'done', outcome: 'loaded', detail: 'two paragraphs', source_ids: [work], cost: 1234 },
      { key: 'item:2', status: 'skipped', outcome: 'already_held', detail: null, source_ids: [], cost: 0 },
      { key: 'item:3', status: 'failed', outcome: null, detail: null, source_ids: [], cost: 0 },
    ]);
    // The work points at the load that last wrote it.
    expect((await library.query('select load_run_id from sources where id = $1', [work])).rows[0].load_run_id).toBe(
      s.runId,
    );
    const [row] = await listRuns(library, { id: s.runId });
    expect(row).toMatchObject({ adapter, status: 'partial', costMicroUsd: 1234, startedBy: 'cli' });
  });

  it('runs items side by side when asked (each still its own row), and still stops on failures in a row', async () => {
    const wide = new pg.Pool({ connectionString: urls.library, max: 4 });
    try {
      let now = 0;
      let most = 0;
      const handler: ItemHandler<{ n: number }> = async ({ n }) => {
        now++;
        most = Math.max(most, now);
        // Each item stays until three have been seen at once (or 2 s pass), so a busy machine, where starting an item
        // takes longer than a short pause, cannot make the runner look narrower than it is.
        const until = Date.now() + 2000;
        while (most < 3 && Date.now() < until) await new Promise((r) => setTimeout(r, 5));
        await new Promise((r) => setTimeout(r, 10));
        now--;
        return { outcome: `n${n}` };
      };
      const s = await runLoad(
        wide,
        { adapter, version: '1' },
        [1, 2, 3, 4, 5, 6, 7].map((n) => ({ key: `p:${n}`, input: { n } })),
        handler,
        { usage, parallel: 3 },
      );
      expect(s.status).toBe('done');
      expect(s.counts).toMatchObject({ items: 7, done: 7 });
      expect(most).toBe(3);

      // Every item fails the same way: the run stops; at most the items already started finish.
      const failing: ItemHandler<{ n: number }> = async () => {
        await new Promise((r) => setTimeout(r, 10));
        throw Object.assign(new Error('no credits'), { code: 'NO_CREDITS' });
      };
      const f = await runLoad(
        wide,
        { adapter, version: '1' },
        Array.from({ length: 20 }, (_, i) => ({ key: `f:${i}`, input: { n: i } })),
        failing,
        { usage, parallel: 3, stopAfter: 4 },
      );
      expect(f.note).toMatch(/Stopped after/);
      expect(f.counts.failed).toBeLessThanOrEqual(4 + 2);
      expect(f.counts.pending).toBeGreaterThanOrEqual(20 - 6);
    } finally {
      await wide.end();
    }
  });

  it('stops at a spending limit before starting another item; a retry goes on from there', async () => {
    // Each item spends 1,000 Voyage tokens and US$0.01.
    const handler: ItemHandler<{ n: number }> = async ({ n }, ctx) => {
      await ctx.usage({
        provider: 'voyage',
        model: 'voyage-law-2',
        purpose: 'embed.library',
        inputTokens: 1000,
        costMicroUsd: 10_000,
      });
      return { outcome: `n${n}` };
    };
    const items = [1, 2, 3, 4, 5, 6].map((n) => ({ key: `lim:${n}`, input: { n } }));
    const tokens = await runLoad(library, { adapter, version: '1' }, items, handler, {
      usage,
      limits: { tokens: { voyage: 2500 } },
    });
    // After 3 items (3,000 tokens) the limit is reached, so no fourth starts.
    expect(tokens.counts).toMatchObject({ done: 3, pending: 3 });
    expect(tokens.note).toMatch(/voyage token limit \(2,500; used 3,000\)/);
    expect(tokens.status).toBe('partial');

    // A retry with a fresh limit loads what was left.
    const rest = await retryRun(library, tokens.runId, handler, { usage, limits: { usd: 0.02 } });
    expect(rest!.counts).toMatchObject({ items: 3, done: 2, pending: 1 });
    expect(rest!.note).toMatch(/spending limit \(US\$0.02/);
    // Provider and model can be named together.
    const byModel = await runLoad(library, { adapter, version: '1' }, items.slice(0, 2), handler, {
      usage,
      limits: { tokens: { 'voyage:voyage-law-2': 1 } },
    });
    expect(byModel.counts).toMatchObject({ done: 1, pending: 1 });
  });

  it('an item that finds a shared allowance spent waits (not failed), and the run stops', async () => {
    const handler: ItemHandler<{ n: number }> = async ({ n }) => {
      if (n >= 3) throw Object.assign(new Error('The Voyage token allowance is used.'), { code: 'LIMIT_REACHED' });
      return { outcome: `n${n}` };
    };
    const s = await runLoad(
      library,
      { adapter, version: '1' },
      [1, 2, 3, 4, 5].map((n) => ({ key: `al:${n}`, input: { n } })),
      handler,
      { usage },
    );
    expect(s.counts).toMatchObject({ done: 2, failed: 0, pending: 3 });
    expect(s.note).toMatch(/allowance is used\. The rest were not tried/);
    expect(s.status).toBe('partial');
  });

  it('stops after failures in a row with the same error, and a retry loads only what is left', async () => {
    let credits = false;
    const handler: ItemHandler<{ n: number }> = async ({ n }) => {
      if (n === 1) return { outcome: 'loaded' };
      if (!credits) throw Object.assign(new Error('no credits'), { code: 'NO_CREDITS' });
      return { outcome: 'loaded' };
    };
    const first = await runLoad(
      library,
      { adapter, version: '1' },
      [1, 2, 3, 4, 5, 6].map((n) => ({ key: `n${n}`, input: { n } })),
      handler,
      { usage, stopAfter: 3 },
    );
    expect(first.status).toBe('partial');
    expect(first.counts).toMatchObject({ done: 1, failed: 3, pending: 2 });
    expect(first.note).toMatch(/Stopped after 3 failures in a row \(NO_CREDITS\)/);

    credits = true;
    const second = await retryRun(library, first.runId, handler, { usage });
    expect(second).not.toBeNull();
    expect(second!.status).toBe('done');
    expect(second!.counts).toMatchObject({ items: 5, done: 5, failed: 0, pending: 0 });
    const [row] = await listRuns(library, { id: second!.runId });
    expect(row!.retryOf).toBe(first.runId);
    // The order is kept: the failed items first, then the ones never tried.
    const keys = (
      await library.query<{ key: string }>('select key from ingest_run_items where run_id = $1 order by seq', [
        second!.runId,
      ])
    ).rows.map((r) => r.key);
    expect(keys).toEqual(['n2', 'n3', 'n4', 'n5', 'n6']);
    // Nothing is left to retry.
    expect(await retryRun(library, second!.runId, handler, { usage })).toBeNull();
  });

  it('a run whose process died shows as stopped, and can be retried', async () => {
    const id = (
      await library.query<{ id: string }>(
        `insert into ingest_runs (adapter, adapter_version, heartbeat_at, started_at)
         values ($1, '1', now() - interval '2 hours', now() - interval '2 hours') returning id`,
        [adapter],
      )
    ).rows[0]!.id;
    await library.query(
      `insert into ingest_run_items (run_id, key, seq, input, status) values
         ($1, 'a', 1, '{}', 'done'), ($1, 'b', 2, '{}', 'running'), ($1, 'c', 3, '{}', 'pending')`,
      [id],
    );
    const [row] = await listRuns(library, { id });
    expect(row).toMatchObject({ status: 'stopped' });
    expect(row!.note).toMatch(/process stopped/);
    const tried: string[] = [];
    const again = await retryRun(library, id, async (_i, ctx) => (tried.push(ctx.key), { outcome: 'loaded' }), {
      usage,
    });
    expect(tried).toEqual(['b', 'c']);
    expect(again!.status).toBe('done');
  });

  it('a retry of a run still running is refused', async () => {
    const id = (
      await library.query<{ id: string }>(
        "insert into ingest_runs (adapter, adapter_version) values ($1, '1') returning id",
        [adapter],
      )
    ).rows[0]!.id;
    await expect(retryRun(library, id, async () => ({ outcome: 'x' }), { usage })).rejects.toThrow(/still running/);
  });
});
