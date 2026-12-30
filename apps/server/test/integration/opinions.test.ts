/**
 * Who wrote which opinion, checked before any paragraph counts as the majority (`checkOpinions`, migration 0034), as
 * the library role with a stand-in second reader: the self-checks flag a misreading without asking; two readings that
 * agree confirm it, two that differ flag it; no reader leaves it pending; a reading already kept for the same text is
 * reused for free; the editor's check is the last word. Creates its own shared judgments and removes them.
 */
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { OpinionReading } from '@nyaai/legal';
import type { BatchGateway, BatchItem, Gateway } from '../../src/services/llm-gateway/index.ts';
import { checkOpinions } from '../../src/services/ingest/opinions.ts';
import {
  collectOpinionBatches,
  planOpinionBatch,
  submitOpinionBatch,
} from '../../src/services/ingest/batch-opinions.ts';
import { noUsage } from '../../src/services/usage/index.ts';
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
    return (await c.query("select to_regclass('public.chunks') is not null as ok")).rows[0]?.ok === true;
  } catch {
    return false;
  } finally {
    await c.end().catch(() => {});
  }
}
const up = await stackUp();

const BENCH = ['D.Y. Chandrachud', 'B.R. Gavai', 'J.B. Pardiwala'];
/** The first reading of every test judgment: ¶1–3 the majority (Chandrachud), ¶4–5 a dissent (Pardiwala). */
const PARAS: [string, string][] = [
  ['majority', 'D.Y. Chandrachud'],
  ['majority', 'D.Y. Chandrachud'],
  ['majority', 'D.Y. Chandrachud'],
  ['dissent', 'J.B. Pardiwala'],
  ['dissent', 'J.B. Pardiwala'],
];
const AGREES: OpinionReading = {
  opinions: [
    { startsAt: 1, author: 'Chandrachud', kind: 'majority' },
    { startsAt: 4, author: 'Pardiwala', kind: 'dissent' },
  ],
  noSingleMajority: false,
  unsure: false,
};
/** Reads ¶4 as the start of a concurrence: the dissent would be counted with the majority. */
const DIFFERS: OpinionReading = {
  opinions: [
    { startsAt: 1, author: 'Chandrachud', kind: 'majority' },
    { startsAt: 4, author: 'Pardiwala', kind: 'concurring' },
  ],
  noSingleMajority: false,
  unsure: false,
};

/** A second reader that gives one fixed answer (or fails) and counts how often it was asked. */
function reader(answer: OpinionReading | Error): Gateway & { asked: number } {
  const g = {
    asked: 0,
    async run(req: Parameters<Gateway['run']>[0]) {
      g.asked++;
      if (answer instanceof Error) throw answer;
      return { data: req.schema.parse(answer), model: 'stand-in', tier: 'light' as const, escalated: false };
    },
  };
  return g as Gateway & { asked: number };
}

describe.skipIf(!up)('checkOpinions (integration)', () => {
  let owner: pg.Pool, library: pg.Pool, globalId: string;
  const made: string[] = [];
  const tag = randomUUID().slice(0, 8);

  /** A live judgment with the first reading in read_opinion and every stored opinion 'unknown' (as 0034 leaves it). */
  async function judgment(
    opts: { bench?: string[] | null; paras?: [string, string][]; sampled?: boolean } = {},
  ): Promise<string> {
    const id = randomUUID();
    made.push(id);
    await owner.query(
      `insert into sources (id, college_id, visibility, type, origin, title, court, court_level, decided_on, content_hash,
                            status, roles_sampled, bench, opinions_check)
       values ($1, $2, 'shared', 'judgment', 'court_site', $3, 'Supreme Court of India', 'supreme_court', '2024-02-15', $4,
               'live', $5, $6, 'pending')`,
      [id, globalId, `Opinions Test v. Union ${tag} ${made.length}`, `op-${id}`, !!opts.sampled, opts.bench ?? null],
    );
    const paras = opts.paras ?? PARAS;
    for (let i = 0; i < paras.length; i++)
      await owner.query(
        `insert into chunks (college_id, visibility, source_id, source_type, status, seq, kind, para_no, para_no_source,
                             opinion, read_opinion, judge, para_role, court, court_level, decided_on, header, text, content_hash)
         values ($1, 'shared', $2, 'judgment', 'live', $3, 'paragraph', $4, 'court', 'unknown', $5, $6, 'discussion',
                 'Supreme Court of India', 'supreme_court', '2024-02-15', $7, $8, $9)`,
        [
          globalId,
          id,
          i + 1,
          String(i + 1),
          paras[i]![0],
          paras[i]![1],
          `Opinions Test › para ${i + 1}`,
          `Paragraph ${i + 1} of the judgment ${tag}.`,
          `op-${id}-${i}`,
        ],
      );
    return id;
  }

  const state = async (id: string) => {
    const s = (
      await owner.query<{ opinions_check: string; opinions_note: { problems?: string[] } | null }>(
        'select opinions_check, opinions_note from sources where id = $1',
        [id],
      )
    ).rows[0]!;
    const opinions = (
      await owner.query<{ opinion: string }>('select opinion from chunks where source_id = $1 order by seq', [id])
    ).rows.map((r) => r.opinion);
    return { check: s.opinions_check, problems: s.opinions_note?.problems ?? [], opinions };
  };

  beforeAll(async () => {
    owner = new pg.Pool({ connectionString: process.env.DATABASE_URL_MIGRATE, max: 2 });
    library = new pg.Pool({ connectionString: process.env.DATABASE_URL_LIBRARY, max: 2 });
    globalId = await sharedLibraryId(owner);
  });

  afterAll(async () => {
    if (!owner) return;
    await owner.query("delete from ai_batches where external_id like 'msgbatch_optest_%'");
    await owner.query('delete from sources where id = any($1)', [made]);
    await Promise.all([owner.end(), library.end()]);
  });

  it('confirms when the second reading agrees, and the paragraphs carry the reading', async () => {
    const id = await judgment({ bench: BENCH });
    const g = reader(AGREES);
    const r = await checkOpinions(id, { library, gateway: g, usage: noUsage });
    expect(r).toMatchObject({ status: 'confirmed', asked: true, problems: [] });
    expect(g.asked).toBe(1);
    expect((await state(id)).opinions).toEqual(['majority', 'majority', 'majority', 'dissent', 'dissent']);

    // Checked again with no reader (a free pass): the kept reading of the same text is reused, nothing is asked.
    const again = await checkOpinions(id, { library, gateway: null, usage: noUsage });
    expect(again).toMatchObject({ status: 'confirmed', asked: false });

    // The text changes (a resplit): the kept reading no longer counts, so with no reader it waits again.
    await owner.query("update chunks set text = text || ' Amended.' where source_id = $1 and seq = 2", [id]);
    const changed = await checkOpinions(id, { library, gateway: null, usage: noUsage });
    expect(changed.status).toBe('pending');
    expect((await state(id)).opinions.every((o) => o === 'unknown')).toBe(true);
  });

  it('flags two readings that differ: no paragraph counts as the majority', async () => {
    const id = await judgment({ bench: BENCH });
    const r = await checkOpinions(id, { library, gateway: reader(DIFFERS), usage: noUsage });
    expect(r.status).toBe('flagged');
    const s = await state(id);
    expect(s.check).toBe('flagged');
    expect(s.problems.length).toBeGreaterThan(0);
    expect(s.opinions.every((o) => o === 'unknown')).toBe(true);
  });

  it('flags a reading that fails a self-check without asking (an author not on the Bench)', async () => {
    const id = await judgment({
      bench: BENCH,
      paras: [...PARAS.slice(0, 3), ['dissent', 'Sanjiv Khanna'], ['dissent', 'Sanjiv Khanna']],
    });
    const g = reader(AGREES);
    const r = await checkOpinions(id, { library, gateway: g, usage: noUsage });
    expect(r.status).toBe('flagged');
    expect(g.asked).toBe(0);
    expect(r.problems.join(' ')).toMatch(/Khanna/);
  });

  it('flags a judgment whose Bench is not known', async () => {
    const id = await judgment({ bench: null });
    const g = reader(AGREES);
    expect((await checkOpinions(id, { library, gateway: g, usage: noUsage })).status).toBe('flagged');
    expect(g.asked).toBe(0);
  });

  it('leaves it pending with no reader, or when the reader fails; the load goes on', async () => {
    const none = await judgment({ bench: BENCH });
    expect((await checkOpinions(none, { library, gateway: null, usage: noUsage })).status).toBe('pending');
    const failing = await judgment({ bench: BENCH });
    const r = await checkOpinions(failing, { library, gateway: reader(new Error('overloaded')), usage: noUsage });
    expect(r).toMatchObject({ status: 'pending', asked: true });
    expect((await state(failing)).opinions.every((o) => o === 'unknown')).toBe(true);
  });

  it('confirms one judge and one opinion without asking', async () => {
    const id = await judgment({
      bench: ['B.V. Nagarathna'],
      paras: [
        ['majority', 'B.V. Nagarathna'],
        ['majority', 'B.V. Nagarathna'],
      ],
    });
    const g = reader(DIFFERS);
    expect((await checkOpinions(id, { library, gateway: g, usage: noUsage })).status).toBe('confirmed');
    expect(g.asked).toBe(0);
    expect((await state(id)).opinions).toEqual(['majority', 'majority']);
  });

  it('as a batch: sends each waiting judgment once, then applies the answers by the same rules', async () => {
    const agrees = await judgment({ bench: BENCH });
    const differs = await judgment({ bench: BENCH });
    const changes = await judgment({ bench: BENCH });
    const alone = await judgment({
      bench: ['B.V. Nagarathna'],
      paras: [
        ['majority', 'B.V. Nagarathna'],
        ['majority', 'B.V. Nagarathna'],
      ],
    });
    const mine = [agrees, differs, changes, alone];
    // A stand-in batch service: remembers what was sent; each judgment's answer is set below.
    const sent: BatchItem[] = [];
    let ended = false;
    const answers = new Map<string, OpinionReading>();
    const batches: BatchGateway = {
      submit: async (items) => {
        sent.push(...items);
        return { id: `msgbatch_optest_${randomUUID()}`, model: 'claude-haiku-5-5' };
      },
      status: async () => ({
        status: ended ? 'ended' : 'in_progress',
        processing: ended ? 0 : 1,
        succeeded: sent.length,
        errored: 0,
        canceled: 0,
        expired: 0,
      }),
      async *results() {
        for (const item of sent) {
          const id = [...answers.keys()].find((k) => item.request.task.includes(k));
          yield { customId: item.customId, kind: 'ok', data: answers.get(id!)!, costMicroUsd: 300 } as never;
        }
      },
    };

    const plan = await planOpinionBatch(library, { sourceIds: mine });
    // One judge, one opinion: decided without asking. The other three become questions.
    expect(plan.decided).toEqual({ confirmed: 1 });
    expect(plan.questions.map((q) => q.sourceId).sort()).toEqual([agrees, differs, changes].sort());
    const r = await submitOpinionBatch(library, batches, plan.questions);
    expect(r.sent).toBe(3);
    // Waiting: not planned again, and still pending (no paragraph counts as the majority).
    expect((await planOpinionBatch(library, { sourceIds: mine })).questions).toEqual([]);
    expect((await state(agrees)).check).toBe('pending');
    expect(await collectOpinionBatches(library, batches, noUsage, { batchIds: r.batchIds })).toMatchObject([
      { state: 'waiting' },
    ]);

    // The answers name their judgment by its title; one judgment's text changes before they arrive.
    const title = async (id: string) =>
      (await owner.query<{ title: string }>('select title from sources where id = $1', [id])).rows[0]!.title;
    answers.set(await title(agrees), AGREES);
    answers.set(await title(differs), DIFFERS);
    answers.set(await title(changes), AGREES);
    await owner.query("update chunks set text = text || ' Amended.' where source_id = $1 and seq = 1", [changes]);
    ended = true;
    const [done] = await collectOpinionBatches(library, batches, noUsage, { batchIds: r.batchIds });
    expect(done).toMatchObject({ state: 'applied', confirmed: 1, flagged: 1, stale: 1, failed: 0 });
    expect((await state(agrees)).opinions).toEqual(['majority', 'majority', 'majority', 'dissent', 'dissent']);
    expect((await state(differs)).check).toBe('flagged');
    // The changed one waits for the next batch.
    expect((await state(changes)).check).toBe('pending');
    expect((await planOpinionBatch(library, { sourceIds: mine })).questions.map((q) => q.sourceId)).toEqual([changes]);
  });

  it("takes the editor's check as the last word", async () => {
    const id = await judgment({ bench: BENCH, sampled: true });
    const g = reader(DIFFERS);
    const r = await checkOpinions(id, { library, gateway: g, usage: noUsage });
    expect(r).toMatchObject({ status: 'confirmed', asked: false });
    expect(g.asked).toBe(0);
    expect((await state(id)).opinions).toEqual(['majority', 'majority', 'majority', 'dissent', 'dissent']);
  });
});
