/**
 * The opinion check's second reading as a batch (migration 0034; decision 2026-12-30): judgments waiting for it are
 * sent to Claude's Message Batches API at half price, and the answers applied when the batch ends (usually within an
 * hour, at most 24). Same rules as the online check (`prepareOpinionCheck` / `applySecondReading`): judgments the
 * editor checked, that fail a self-check, or that one judge wrote alone are decided at once without being sent.
 * Until its answer is applied a judgment stays pending, so none of its paragraphs counts as the majority.
 *
 * Each request's id carries the first characters of the paragraph texts' fingerprint: an answer about text that has
 * changed since (a resplit) is not applied, and the judgment is sent again. Run as the library role.
 */
import { PROMPTS } from '@nyaai/prompts';
import type pg from 'pg';
import type { BatchGateway } from '../llm-gateway/index.ts';
import type { UsageSink } from '../usage/index.ts';
import {
  OpinionReadingSchema,
  applySecondReading,
  markOpinionsPending,
  prepareOpinionCheck,
  type OpinionCheck,
} from './opinions.ts';

type Db = pg.Pool | pg.PoolClient;
const PROMPT = PROMPTS['opinions.read'];
/** One batch holds at most this many characters of tasks: small enough to upload in time (see batch-label.ts). */
const BATCH_CHARS = 25_000_000;
const HASH_CHARS = 16;

export interface OpinionBatchPlan {
  /** Judgments decided without asking (editor's check, a failed self-check, one judge), by verdict. */
  decided: Partial<Record<OpinionCheck, number>>;
  /** Questions for the second reader, newest judgments first. */
  questions: { sourceId: string; task: string; textsHash: string }[];
  /** Characters of the system prompt and every task, to estimate the cost. */
  chars: number;
}

/**
 * The judgments still waiting for a second reading (or these ones), newest decisions first, that are not already in
 * an open batch: each is decided at once where it can be, otherwise becomes a question.
 */
export async function planOpinionBatch(db: Db, opts: { sourceIds?: string[] } = {}): Promise<OpinionBatchPlan> {
  const ids = (
    await db.query<{ id: string }>(
      `with waiting as (
         select distinct unnest(i.refs) as id from ai_batch_items i join ai_batches b on b.id = i.batch_id
          where b.status = 'submitted' and i.status = 'pending' and b.prompt_id = $2)
       select s.id from sources s
        where s.type = 'judgment' and s.status <> 'retired'
          and (s.opinions_check is null or s.opinions_check = 'pending')
          and ($1::uuid[] is null or s.id = any($1::uuid[]))
          and not exists (select 1 from waiting w where w.id = s.id)
        order by s.decided_on desc nulls last, s.created_at`,
      [opts.sourceIds ?? null, PROMPT.id],
    )
  ).rows.map((r) => r.id);
  const plan: OpinionBatchPlan = { decided: {}, questions: [], chars: 0 };
  for (const id of ids) {
    const step = await prepareOpinionCheck(db, id);
    if (step.kind === 'not_a_judgment') continue;
    if (step.kind === 'decided') {
      plan.decided[step.status] = (plan.decided[step.status] ?? 0) + 1;
      continue;
    }
    await markOpinionsPending(db, id, step);
    plan.questions.push({ sourceId: id, task: step.task, textsHash: step.textsHash });
    plan.chars += PROMPT.system.length + step.task.length;
  }
  return plan;
}

/** Sends the plan's questions (all, or the first `limit`) in as many batches as their size needs. */
export async function submitOpinionBatch(
  db: Db,
  gateway: BatchGateway,
  questions: OpinionBatchPlan['questions'],
  opts: { loadRunId?: string } = {},
): Promise<{ batchIds: string[]; sent: number }> {
  const groups: OpinionBatchPlan['questions'][] = [];
  let size = Infinity;
  for (const q of questions) {
    if (size + q.task.length > BATCH_CHARS) {
      groups.push([]);
      size = 0;
    }
    groups.at(-1)!.push(q);
    size += q.task.length;
  }
  const batchIds: string[] = [];
  for (const group of groups) {
    const items = group.map((q, i) => ({
      customId: `op-${i + 1}-${q.textsHash.slice(0, HASH_CHARS)}`,
      request: { prompt: PROMPT, schema: OpinionReadingSchema, task: q.task },
    }));
    const sent = await gateway.submit(items);
    const batch = (
      await db.query<{ id: string }>(
        `insert into ai_batches (provider, external_id, prompt_id, prompt_version, model, requests, load_run_id)
         values ('anthropic', $1, $2, $3, $4, $5, $6) returning id`,
        [sent.id, PROMPT.id, PROMPT.version, sent.model, items.length, opts.loadRunId ?? null],
      )
    ).rows[0]!;
    await db.query(
      `insert into ai_batch_items (batch_id, custom_id, refs)
       select $1, x.custom_id, array[x.source_id::uuid] from jsonb_to_recordset($2::jsonb) as x(custom_id text, source_id text)`,
      [batch.id, JSON.stringify(items.map((it, i) => ({ custom_id: it.customId, source_id: group[i]!.sourceId })))],
    );
    batchIds.push(batch.id);
  }
  return { batchIds, sent: questions.length };
}

export interface OpinionCollectResult {
  batchId: string;
  externalId: string;
  state: 'waiting' | 'applied';
  processing?: number;
  confirmed?: number;
  flagged?: number;
  /** Answers not applied: the text changed since, or the editor decided meanwhile (sent again if still waiting). */
  stale?: number;
  failed?: number;
  costMicroUsd?: number;
}

/** Checks every opinion batch still waiting; applies the answers of those that ended. Safe to run again. */
export async function collectOpinionBatches(
  db: Db,
  gateway: BatchGateway,
  usage: UsageSink,
  opts: { batchIds?: string[] } = {},
): Promise<OpinionCollectResult[]> {
  const open = (
    await db.query<{ id: string; external_id: string }>(
      `select id, external_id from ai_batches
        where provider = 'anthropic' and status = 'submitted' and prompt_id = $1 and ($2::uuid[] is null or id = any($2))
        order by submitted_at`,
      [PROMPT.id, opts.batchIds ?? null],
    )
  ).rows;
  const out: OpinionCollectResult[] = [];
  for (const b of open) {
    const st = await gateway.status(b.external_id);
    if (st.status !== 'ended') {
      out.push({ batchId: b.id, externalId: b.external_id, state: 'waiting', processing: st.processing });
      continue;
    }
    const sourceOf = new Map(
      (
        await db.query<{ custom_id: string; refs: string[] }>(
          "select custom_id, refs from ai_batch_items where batch_id = $1 and status = 'pending'",
          [b.id],
        )
      ).rows.map((r) => [r.custom_id, r.refs[0]!]),
    );
    const n = { confirmed: 0, flagged: 0, stale: 0, failed: 0, cost: 0 };
    for await (const r of gateway.results(b.external_id, OpinionReadingSchema, { ...PROMPT }, usage)) {
      n.cost += r.costMicroUsd;
      const sourceId = sourceOf.get(r.customId);
      if (!sourceId) continue; // already applied (a second run), or not ours
      const done = (status: 'applied' | 'failed', detail: string | null = null) =>
        db.query('update ai_batch_items set status = $3, detail = $4 where batch_id = $1 and custom_id = $2', [
          b.id,
          r.customId,
          status,
          detail,
        ]);
      if (r.kind === 'failed') {
        n.failed++;
        await done('failed', `${r.reason}: ${r.detail}`);
        continue;
      }
      // Asked again now: the editor may have decided meanwhile, or the text changed (then the answer is about
      // other words, and the judgment waits for the next batch).
      const step = await prepareOpinionCheck(db, sourceId);
      const sentHash = r.customId.split('-').at(-1)!;
      if (step.kind !== 'ask' || !step.textsHash.startsWith(sentHash)) {
        n.stale++;
        await done('applied', step.kind === 'ask' ? 'text changed since it was sent' : 'decided meanwhile');
        continue;
      }
      const v = await applySecondReading(db, sourceId, step, r.data);
      if (v.status === 'confirmed') n.confirmed++;
      else n.flagged++;
      await done('applied');
    }
    const run = (
      await db.query<{ load_run_id: string | null }>(
        `update ai_batches set status = 'applied', applied_at = now(), succeeded = $2, failed = $3,
                cost_micro_usd = cost_micro_usd + $4 where id = $1 returning load_run_id`,
        [b.id, st.succeeded, n.failed, n.cost],
      )
    ).rows[0]?.load_run_id;
    if (run)
      await db.query(
        `update ingest_runs set cost_micro_usd = cost_micro_usd + $2, heartbeat_at = now(),
                counts = counts || jsonb_build_object(
                  'opinionsConfirmed', coalesce((counts->>'opinionsConfirmed')::int, 0) + $3,
                  'opinionsFlagged', coalesce((counts->>'opinionsFlagged')::int, 0) + $4,
                  'requestsFailed', coalesce((counts->>'requestsFailed')::int, 0) + $5)
          where id = $1`,
        [run, Math.ceil(n.cost), n.confirmed, n.flagged, n.failed],
      );
    out.push({
      batchId: b.id,
      externalId: b.external_id,
      state: 'applied',
      confirmed: n.confirmed,
      flagged: n.flagged,
      stale: n.stale,
      failed: n.failed,
      costMicroUsd: n.cost,
    });
  }
  return out;
}
