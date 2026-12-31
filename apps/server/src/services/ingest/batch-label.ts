/**
 * The labeller as a batch (library plan step 10; migration 0030): judgment paragraphs left "not sure" ('unknown') are
 * sent to Claude's Message Batches API at half price, and the answers are applied when the batch ends, often within
 * an hour, at most 24. For large loads (a year of eSCR, the 1,332 paragraphs of step 11): finish the sources without
 * the labeller (they get 'unknown', the safe side), then send them here.
 *
 * Same rules as `relabelSource`: judgments only, never one whose labels the editor checked, only paragraphs still
 * 'unknown', and an answer changes only the paragraphs its own request asked about. A paragraph already waiting in a
 * batch is not sent again. Run as the library role.
 */
import { PROMPTS } from '@nyaai/prompts';
import type pg from 'pg';
import type { BatchGateway } from '../llm-gateway/index.ts';
import type { UsageSink } from '../usage/index.ts';
import { LABEL_BATCH_CHARS, Labels, batchByChars, labelContext, labelTask } from './finish.ts';

type Db = pg.Pool | pg.PoolClient;
const PROMPT = PROMPTS['labeller.roles'];

/**
 * One batch holds at most this many characters of tasks. The API takes 256 MB a batch, but an 80 MB upload of the
 * 2018-2026 labels timed out on the client ("Request timed out"; Anthropic had not created it), so a large load is
 * sent as several smaller batches, each applied on its own.
 */
export const BATCH_CHARS = 25_000_000;

export interface SubmitResult {
  /** The first batch sent (null when nothing was), and every batch when the load needed several. */
  batchId: string | null;
  batchIds: string[];
  paragraphs: number;
  requests: number;
  sources: number;
}

export interface LabelPlan {
  items: {
    customId: string;
    refs: string[];
    request: { prompt: typeof PROMPT; schema: typeof Labels; task: string };
  }[];
  paragraphs: number;
  sources: number;
}

/**
 * What a label batch would send, without sending it: every "not sure" paragraph of these judgments (or all judgments)
 * that is not already waiting in a batch and that this version of the labeller has not already answered "not sure"
 * (asking the same question again rarely changes the answer; step 14 re-sent 5,045 such paragraphs). `again` takes
 * those too. A new prompt version asks about them anew by itself.
 */
export async function planLabelBatch(db: Db, opts: { sourceIds?: string[]; again?: boolean } = {}): Promise<LabelPlan> {
  const paras = (
    await db.query<{ id: string; text: string; source_id: string }>(
      `with asked as (
         select distinct unnest(i.refs) as id from ai_batch_items i join ai_batches b on b.id = i.batch_id
          where (b.status = 'submitted' and i.status = 'pending')
             or (i.status = 'applied' and b.prompt_id = $2 and b.prompt_version = $3 and not $4))
       select c.id, c.text, c.source_id from chunks c join sources s on s.id = c.source_id
        where s.type = 'judgment' and s.status <> 'retired' and not s.roles_sampled
          and c.kind <> 'headnote' and c.para_role = 'unknown' and c.status <> 'retired'
          and ($1::uuid[] is null or s.id = any($1::uuid[]))
          and not exists (select 1 from asked a where a.id = c.id)
        order by s.created_at, c.seq`,
      [opts.sourceIds ?? null, PROMPT.id, PROMPT.version, !!opts.again],
    )
  ).rows;
  // One request per source's group of paragraphs, so an answer never mixes judgments.
  const bySource = new Map<string, typeof paras>();
  for (const p of paras) bySource.set(p.source_id, [...(bySource.get(p.source_id) ?? []), p]);
  // Each request carries its judgment's name and where each paragraph sits (labeller v2), as online.
  const groups: { ids: string[]; task: string }[] = [];
  for (const [sourceId, ps] of bySource) {
    const { ctx, at } = await labelContext(db, sourceId);
    for (const g of batchByChars(ps, LABEL_BATCH_CHARS))
      groups.push({
        ids: g.map((p) => p.id),
        task: labelTask(
          g.map((p) => ({ id: p.id, text: p.text, ...at.get(p.id) })),
          ctx,
        ),
      });
  }
  const items = groups.map((g, i) => ({
    customId: `lbl-${i + 1}`,
    refs: g.ids,
    request: { prompt: PROMPT, schema: Labels, task: g.task },
  }));
  return { items, paragraphs: paras.length, sources: bySource.size };
}

/** Sends what `planLabelBatch` finds, in parts of at most BATCH_CHARS characters. */
export async function submitLabelBatch(
  db: Db,
  gateway: BatchGateway,
  opts: { sourceIds?: string[]; loadRunId?: string; again?: boolean } = {},
): Promise<SubmitResult> {
  const { items, paragraphs, sources } = await planLabelBatch(db, opts);
  if (!items.length) return { batchId: null, batchIds: [], paragraphs: 0, requests: 0, sources: 0 };
  // Split by size (BATCH_CHARS); each part is its own batch, logbook row and set of answers.
  const parts: (typeof items)[] = [];
  let size = Infinity;
  for (const it of items) {
    const n = PROMPT.system.length + it.request.task.length;
    if (size + n > BATCH_CHARS) {
      parts.push([]);
      size = 0;
    }
    parts.at(-1)!.push(it);
    size += n;
  }
  const batchIds: string[] = [];
  for (const part of parts) {
    const sent = await gateway.submit(part.map(({ customId, request }) => ({ customId, request })));
    const batch = (
      await db.query<{ id: string }>(
        `insert into ai_batches (provider, external_id, prompt_id, prompt_version, model, requests, load_run_id)
         values ('anthropic', $1, $2, $3, $4, $5, $6) returning id`,
        [sent.id, PROMPT.id, PROMPT.version, sent.model, part.length, opts.loadRunId ?? null],
      )
    ).rows[0]!;
    await db.query(
      `insert into ai_batch_items (batch_id, custom_id, refs)
       select $1, x.custom_id, array(select jsonb_array_elements_text(x.refs)::uuid)
         from jsonb_to_recordset($2::jsonb) as x(custom_id text, refs jsonb)`,
      [batch.id, JSON.stringify(part.map((it) => ({ custom_id: it.customId, refs: it.refs })))],
    );
    batchIds.push(batch.id);
  }
  return {
    batchId: batchIds[0] ?? null,
    batchIds,
    paragraphs,
    requests: items.length,
    sources,
  };
}

export interface CollectResult {
  batchId: string;
  externalId: string;
  state: 'waiting' | 'applied';
  /** While waiting: requests still being processed. */
  processing?: number;
  placed?: number;
  stillUnsure?: number;
  failed?: number;
  costMicroUsd?: number;
}

/** Checks every batch still waiting; applies the answers of those that ended. Safe to run again at any time. */
export async function collectBatches(
  db: Db,
  gateway: BatchGateway,
  usage: UsageSink,
  /** Only these batches (ai_batches ids). Tests pass their own: a stand-in service must never touch a real batch. */
  opts: { batchIds?: string[] } = {},
): Promise<CollectResult[]> {
  const open = (
    await db.query<{ id: string; external_id: string }>(
      `select id, external_id from ai_batches
        where provider = 'anthropic' and status = 'submitted' and prompt_id = $1 and ($2::uuid[] is null or id = any($2))
        order by submitted_at`,
      [PROMPT.id, opts.batchIds ?? null],
    )
  ).rows;
  const out: CollectResult[] = [];
  for (const b of open) {
    const st = await gateway.status(b.external_id);
    if (st.status !== 'ended') {
      out.push({ batchId: b.id, externalId: b.external_id, state: 'waiting', processing: st.processing });
      continue;
    }
    const refs = new Map(
      (
        await db.query<{ custom_id: string; refs: string[] }>(
          "select custom_id, refs from ai_batch_items where batch_id = $1 and status = 'pending'",
          [b.id],
        )
      ).rows.map((r) => [r.custom_id, new Set(r.refs)]),
    );
    let placed = 0,
      unsure = 0,
      failed = 0,
      cost = 0;
    for await (const r of gateway.results(b.external_id, Labels, { ...PROMPT }, usage)) {
      cost += r.costMicroUsd;
      const mine = refs.get(r.customId);
      if (!mine) continue; // already applied (a second run), or not ours
      if (r.kind === 'failed') {
        failed++;
        await db.query(
          "update ai_batch_items set status = 'failed', detail = $3 where batch_id = $1 and custom_id = $2",
          [b.id, r.customId, `${r.reason}: ${r.detail}`],
        );
        continue;
      }
      // Only the paragraphs this request asked about, still 'unknown', in a judgment the editor has not checked.
      const answers = r.data.labels.filter((l) => mine.has(l.id) && l.role !== 'unknown');
      let placedHere = 0;
      if (answers.length) {
        const u = await db.query(
          // Two keys (migration 0033): a paragraph the rules guessed is the holding needs the labeller to agree;
          // if it does not, the paragraph stays "not sure" (not counted as placed).
          `update chunks c set para_role = v.role::para_role
             from unnest($1::uuid[], $2::text[]) as v(id, role), sources s
            where c.id = v.id and s.id = c.source_id and c.para_role = 'unknown' and not s.roles_sampled
              and (c.rule_role is distinct from 'holding' or v.role in ('holding', 'discussion'))`,
          [answers.map((a) => a.id), answers.map((a) => a.role)],
        );
        placedHere = u.rowCount ?? 0;
      }
      placed += placedHere;
      unsure += mine.size - placedHere;
      await db.query("update ai_batch_items set status = 'applied' where batch_id = $1 and custom_id = $2", [
        b.id,
        r.customId,
      ]);
    }
    const run = (
      await db.query<{ load_run_id: string | null }>(
        `update ai_batches set status = 'applied', applied_at = now(), succeeded = $2, failed = $3,
                cost_micro_usd = cost_micro_usd + $4 where id = $1 returning load_run_id`,
        [b.id, st.succeeded, failed, cost],
      )
    ).rows[0]?.load_run_id;
    // The load that sent it (step 12): the answers' cost and what they placed go into its logbook.
    if (run)
      await db.query(
        `update ingest_runs set cost_micro_usd = cost_micro_usd + $2, heartbeat_at = now(),
                counts = counts || jsonb_build_object('placed', coalesce((counts->>'placed')::int, 0) + $3,
                                                      'stillNotSure', coalesce((counts->>'stillNotSure')::int, 0) + $4,
                                                      'requestsFailed', coalesce((counts->>'requestsFailed')::int, 0) + $5)
          where id = $1`,
        [run, Math.ceil(cost), placed, unsure, failed],
      );
    out.push({
      batchId: b.id,
      externalId: b.external_id,
      state: 'applied',
      placed,
      stillUnsure: unsure,
      failed,
      costMicroUsd: cost,
    });
  }
  return out;
}
