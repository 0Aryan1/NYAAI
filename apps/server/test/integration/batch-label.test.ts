/**
 * The labeller as a batch (library step 10, migration 0030) against the real database, with a stand-in for Claude's
 * batch service: "not sure" paragraphs are sent once (not again while waiting); a batch still running is left alone;
 * an ended batch's answers change only the paragraphs their own request asked about, still "not sure", in judgments
 * the editor has not checked; a failed request is recorded; collecting again changes nothing. Nothing is billed.
 */
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BatchGateway, BatchItem, BatchOutcome } from '../../src/services/llm-gateway/index.ts';
import { collectBatches, submitLabelBatch } from '../../src/services/ingest/batch-label.ts';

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
    return (await c.query("select to_regclass('public.ai_batches') is not null as ok")).rows[0]?.ok === true;
  } catch {
    return false;
  } finally {
    await c.end().catch(() => {});
  }
}
const dbReady = await reachable();

/** A stand-in batch service: remembers what was sent; answers are set by the test. */
function fakeBatches() {
  const sent: BatchItem[][] = [];
  let ended = false;
  let answer: (item: BatchItem, ids: string[]) => BatchOutcome<{ labels: { id: string; role: string }[] }> = () => {
    throw new Error('no answer set');
  };
  const ids = (task: string) => [...task.matchAll(/paragraph id=([0-9a-f-]{36})/g)].map((m) => m[1]!);
  const gateway: BatchGateway = {
    submit: async (items) => {
      sent.push(items);
      return { id: `msgbatch_test_${randomUUID()}`, model: 'claude-haiku-5-5' };
    },
    status: async () => ({
      status: ended ? 'ended' : 'in_progress',
      processing: ended ? 0 : 1,
      succeeded: 1,
      errored: 0,
      canceled: 0,
      expired: 0,
    }),
    async *results() {
      for (const batch of sent) for (const item of batch) yield answer(item, ids(item.request.task)) as never;
    },
  };
  return {
    gateway,
    sent,
    end: () => void (ended = true),
    answerWith: (f: typeof answer) => void (answer = f),
  };
}

describe.skipIf(!dbReady)('the labeller as a batch (integration)', () => {
  let owner: pg.Pool, library: pg.Pool;
  const made: string[] = [];
  const paras: Record<string, string[]> = {};

  async function judgment(rolesSampled = false) {
    const id = randomUUID();
    made.push(id);
    await library.query(
      `insert into sources (id, college_id, visibility, type, origin, title, content_hash, status, roles_sampled, court_level)
       values ($1::uuid, global_college(), 'shared', 'judgment', 'indian_kanoon', 'Batch Test v. State', $1::text, 'provisional', $2, 'supreme_court')`,
      [id, rolesSampled],
    );
    paras[id] = [];
    for (let i = 1; i <= 3; i++) {
      const cid = randomUUID();
      paras[id]!.push(cid);
      await library.query(
        `insert into chunks (id, college_id, visibility, source_id, seq, kind, source_type, text, content_hash, para_no, opinion, para_role)
         values ($1, global_college(), 'shared', $2, $3, 'paragraph', 'judgment', $4, $5, $6, 'majority', 'unknown')`,
        [cid, id, i, `Paragraph ${i} of a test judgment.`, `${id}-${i}`, String(i)],
      );
    }
    return id;
  }
  const roles = async (id: string) =>
    (await library.query('select para_role from chunks where source_id = $1 order by seq', [id])).rows.map(
      (r) => r.para_role,
    );

  beforeAll(() => {
    owner = new pg.Pool({ connectionString: urls.owner, max: 1 });
    library = new pg.Pool({ connectionString: urls.library, max: 1 });
  });
  afterAll(async () => {
    if (!owner) return;
    await owner.query("delete from ai_batches where external_id like 'msgbatch_test_%'");
    await owner.query('delete from sources where id = any($1)', [made]);
    await Promise.all([owner.end(), library.end()]);
  });

  it('sends once, waits, then applies only what each request asked about', async () => {
    const a = await judgment();
    const checked = await judgment(true);
    const f = fakeBatches();

    const sent = await submitLabelBatch(library, f.gateway, { sourceIds: [a, checked] });
    expect(sent).toMatchObject({ paragraphs: 3, requests: 1, sources: 1 }); // the checked judgment is never sent
    expect(await submitLabelBatch(library, f.gateway, { sourceIds: [a] })).toMatchObject({
      batchId: null,
      batchIds: [],
      paragraphs: 0,
    });

    // Still running: nothing changes.
    f.answerWith(() => {
      throw new Error('not yet');
    });
    expect(await collectBatches(library, f.gateway, async () => {}, { batchIds: [sent.batchId!] })).toEqual(
      expect.arrayContaining([expect.objectContaining({ batchId: sent.batchId, state: 'waiting' })]),
    );
    expect(await roles(a)).toEqual(['unknown', 'unknown', 'unknown']);

    // Ended: two placed, one still unsure; an answer about a paragraph of another judgment is ignored.
    f.end();
    const [p1, p2] = paras[a]!;
    f.answerWith((item) => ({
      customId: item.customId,
      kind: 'ok',
      costMicroUsd: 40,
      data: {
        labels: [
          { id: p1!, role: 'holding' },
          { id: p2!, role: 'facts' },
          { id: paras[checked]![0]!, role: 'holding' },
        ],
      },
    }));
    const done = (await collectBatches(library, f.gateway, async () => {}, { batchIds: [sent.batchId!] })).find(
      (r) => r.batchId === sent.batchId,
    );
    expect(done).toMatchObject({ state: 'applied', placed: 2, stillUnsure: 1, failed: 0, costMicroUsd: 40 });
    expect(await roles(a)).toEqual(['holding', 'facts', 'unknown']);
    expect(await roles(checked)).toEqual(['unknown', 'unknown', 'unknown']);
    expect(
      (await owner.query('select status, cost_micro_usd::int as cost from ai_batches where id = $1', [sent.batchId]))
        .rows,
    ).toEqual([{ status: 'applied', cost: 40 }]);

    // The paragraph the labeller left "not sure" is not sent again by the same labeller, unless asked to.
    expect(await submitLabelBatch(library, fakeBatches().gateway, { sourceIds: [a] })).toMatchObject({
      batchId: null,
      batchIds: [],
      paragraphs: 0,
    });
    expect(await submitLabelBatch(library, fakeBatches().gateway, { sourceIds: [a], again: true })).toMatchObject({
      paragraphs: 1,
    });

    // Collecting again finds nothing waiting for this batch.
    expect(
      (await collectBatches(library, f.gateway, async () => {}, { batchIds: [sent.batchId!] })).some(
        (r) => r.batchId === sent.batchId,
      ),
    ).toBe(false);
  });

  it('needs the labeller to agree before a paragraph the rules guessed is the holding (two keys)', async () => {
    const j = await judgment();
    const [p1, p2, p3] = paras[j]!;
    await library.query("update chunks set rule_role = 'holding' where id = any($1::uuid[])", [[p1, p2]]);
    const f = fakeBatches();
    const sent = await submitLabelBatch(library, f.gateway, { sourceIds: [j] });
    f.end();
    f.answerWith((item) => ({
      customId: item.customId,
      kind: 'ok',
      costMicroUsd: 0,
      data: {
        labels: [
          { id: p1!, role: 'holding' }, // both keys: the holding
          { id: p2!, role: 'facts' }, // they disagree: not sure
          { id: p3!, role: 'discussion' }, // no guess from the rules: the labeller's answer
        ],
      },
    }));
    const done = (await collectBatches(library, f.gateway, async () => {}, { batchIds: [sent.batchId!] })).find(
      (r) => r.batchId === sent.batchId,
    );
    expect(done).toMatchObject({ state: 'applied', placed: 2, stillUnsure: 1 });
    expect(await roles(j)).toEqual(['holding', 'unknown', 'discussion']);
  });

  it('records a failed request and leaves its paragraphs unsure, free to be sent again', async () => {
    const b = await judgment();
    const f = fakeBatches();
    const sent = await submitLabelBatch(library, f.gateway, { sourceIds: [b] });
    f.end();
    f.answerWith((item) => ({
      customId: item.customId,
      kind: 'failed',
      reason: 'expired',
      detail: 'expired',
      costMicroUsd: 0,
    }));
    const done = (await collectBatches(library, f.gateway, async () => {}, { batchIds: [sent.batchId!] })).find(
      (r) => r.batchId === sent.batchId,
    );
    expect(done).toMatchObject({ state: 'applied', placed: 0, failed: 1 });
    expect(
      (await owner.query('select status, detail from ai_batch_items where batch_id = $1', [sent.batchId])).rows,
    ).toEqual([{ status: 'failed', detail: 'expired: expired' }]);
    expect(await roles(b)).toEqual(['unknown', 'unknown', 'unknown']);
    expect(await submitLabelBatch(library, fakeBatches().gateway, { sourceIds: [b] })).toMatchObject({ paragraphs: 3 });
  });
});
