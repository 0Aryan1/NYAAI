/**
 * The logbook of every load (library plan step 12; migration 0031). A load is a run of one adapter over a list of
 * items (Kanoon documents, Acts, eSCR judgments, sources to finish …). `runLoad` records the run and each item before
 * starting, then loads the items one by one:
 *   - each item's result, the works it wrote, its cost and its error are kept; the works point at the run
 *     (`load_run_id`), so it is known which load last wrote each work and copy;
 *   - one item failing does not stop the others, but five failures in a row with the same error (no credits, a key
 *     refused, a site down) stop the run, leaving the rest "pending" instead of failing them all;
 *   - every AI or search call made for an item adds its cost to the item and the run at once, and keeps the run's
 *     heartbeat, so a crash keeps what was spent, and a run not heard from for 30 minutes shows as "stopped";
 *   - at the end the run's status (done, partial, failed) and a quality summary of what it wrote are saved.
 * `retryRun` loads the failed and unstarted items of a run again, as a new run pointing at it.
 */
import type pg from 'pg';
import type { UsageSink } from '../usage/index.ts';

type Db = Pick<pg.Pool, 'query'>;

export interface LoadItem<I = unknown> {
  /** Unique within the run: 'kanoon:1214064', 'act:Companies Act, 2013', 'source:<uuid>'. */
  key: string;
  /** What the adapter needs to load it (kept, so a retry can load it again). JSON only. */
  input: I;
}

export interface ItemResult {
  /** The adapter's word for what happened: 'loaded', 'duplicate', 'already_held', 'not_found' … */
  outcome: string;
  /** The works this item wrote. */
  sourceIds?: (string | null | undefined)[];
  /** Nothing needed doing (already in the library, nothing to relabel): counted apart from loads. */
  skipped?: boolean;
  /** One line for a person ("412 sections; MISSING 5, 7"). */
  detail?: string;
}

export interface ItemContext {
  runId: string;
  key: string;
  /** Pass this to every AI or search service the item uses: its cost goes to the item and the run. */
  usage: UsageSink;
}

export type ItemHandler<I> = (input: I, ctx: ItemContext) => Promise<ItemResult>;

export interface RunSpec {
  adapter: string;
  /** The adapter's own version; bump it when what it writes changes. */
  version: string;
  args?: Record<string, unknown>;
  startedBy?: 'cli' | 'worker';
  retryOf?: string | null;
}

export interface RunOptions {
  /** The usage sink calls are written to (the run adds their cost to itself as well). */
  usage: UsageSink;
  /** One line per item, for a command line. */
  log?: (line: string) => void;
  /** Stop after this many failures in a row with the same error code (default 5); 0 never stops. */
  stopAfter?: number;
  /**
   * How many items run at the same time (default 1). Loads that wait on an outside service (Voyage, a download) are
   * faster side by side; the database pool must have at least this many connections plus one.
   */
  parallel?: number;
  /**
   * Spending limits for this run, checked before each item starts: once one is reached no new item is started and
   * the rest stay pending for a retry (items already running finish, so a run can pass a limit by a few items).
   * `usd`: the run's own cost; `tokens`: input tokens by provider ('voyage') or provider and model
   * ('voyage:voyage-law-2'). A free allowance on an outside account, or a budget the owner set, is kept this way.
   */
  limits?: RunLimits;
}

export interface RunLimits {
  usd?: number;
  tokens?: Record<string, number>;
}

export type RunStatus = 'running' | 'done' | 'partial' | 'failed' | 'stopped';

export interface RunCounts {
  items: number;
  done: number;
  skipped: number;
  failed: number;
  pending: number;
  /** Items by the adapter's outcome word. */
  outcomes: Record<string, number>;
}

export interface RunQuality {
  works: number;
  byStatus: Record<string, number>;
  units: number;
  unitsNeedingReview: number;
  /** Judgment paragraphs (headnotes aside) and how many are still "not sure". */
  paragraphs: number;
  paragraphsNotSure: number;
  /** Units search cannot find yet (no embedding; a section searched through its sub-sections is not counted). */
  unitsNotEmbedded: number;
  scanned: number;
  actsMissingSections: number;
  /** Open questions to the editor about a second copy, involving these works. */
  possibleDuplicates: number;
}

export interface RunSummary {
  runId: string;
  status: RunStatus;
  counts: RunCounts;
  costMicroUsd: number;
  seconds: number;
  quality: RunQuality;
  errors: { key: string; code: string; message: string }[];
  note: string | null;
}

const STALE_MINUTES = 30;
const MAX_ERRORS_KEPT = 50;

/** A short code for an error: one that names its own code, an HTTP status, or the error's kind. */
export function errorCode(err: unknown): string {
  const code = (err as { code?: unknown })?.code;
  if (typeof code === 'string' && /^[A-Z_]{3,40}$/.test(code)) return code;
  const status = (err as { status?: unknown })?.status;
  if (typeof status === 'number') return `HTTP_${status}`;
  const name = (err as Error)?.name;
  return name && name !== 'Error' ? name : 'FAILED';
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 1000);

/** Records a run and its items, loads the items in order and returns what happened. */
export async function runLoad<I>(
  db: Db,
  spec: RunSpec,
  items: LoadItem<I>[],
  handler: ItemHandler<I>,
  opts: RunOptions,
): Promise<RunSummary> {
  const runId = (
    await db.query<{ id: string }>(
      `insert into ingest_runs (adapter, adapter_version, args, started_by, retry_of)
       values ($1, $2, $3::jsonb, $4, $5) returning id`,
      [spec.adapter, spec.version, JSON.stringify(spec.args ?? {}), spec.startedBy ?? 'cli', spec.retryOf ?? null],
    )
  ).rows[0]!.id;
  await db.query(
    `insert into ingest_run_items (run_id, key, seq, input)
     select $1, t.e->>'key', t.n::int, t.e->'input' from jsonb_array_elements($2::jsonb) with ordinality as t(e, n)
     on conflict do nothing`,
    [runId, JSON.stringify(items.map((i) => ({ key: i.key, input: i.input ?? {} })))],
  );
  return processRun(db, runId, handler, opts);
}

/**
 * Loads the failed and unstarted items of a run again, as a new run (`retry_of` points at the old one), with the
 * same adapter and arguments. The handler must be the adapter's own. Returns null when nothing is left to retry.
 */
export async function retryRun<I>(
  db: Db,
  runId: string,
  handler: ItemHandler<I>,
  opts: RunOptions,
): Promise<RunSummary | null> {
  await markStopped(db);
  const run = (
    await db.query<{ adapter: string; adapter_version: string; args: Record<string, unknown>; status: RunStatus }>(
      'select adapter, adapter_version, args, status from ingest_runs where id = $1',
      [runId],
    )
  ).rows[0];
  if (!run) throw new Error(`run ${runId} not found`);
  if (run.status === 'running') throw new Error(`run ${runId} is still running`);
  const left = (
    await db.query<{ key: string; input: I }>(
      "select key, input from ingest_run_items where run_id = $1 and status in ('pending', 'running', 'failed') order by seq",
      [runId],
    )
  ).rows;
  if (!left.length) return null;
  return runLoad(
    db,
    { adapter: run.adapter, version: run.adapter_version, args: run.args, retryOf: runId },
    left,
    handler,
    opts,
  );
}

async function processRun<I>(db: Db, runId: string, handler: ItemHandler<I>, opts: RunOptions): Promise<RunSummary> {
  const started = Date.now();
  const stopAfter = opts.stopAfter ?? 5;
  const items = (
    await db.query<{ key: string; input: I }>(
      "select key, input from ingest_run_items where run_id = $1 and status = 'pending' order by seq",
      [runId],
    )
  ).rows;
  // Failures in a row with the same error code (an object, so the checks after try/catch see its updates).
  const streak = { code: '', n: 0 };
  let note: string | null = null;
  let stopped = false;
  // What this run has spent, for its limits.
  const spent = { micro: 0, tokens: new Map<string, number>() };
  const limitReached = (): string | null => {
    const l = opts.limits;
    if (!l) return null;
    if (l.usd !== undefined && spent.micro >= l.usd * 1e6)
      return `Stopped at its spending limit (US$${l.usd}; spent US$${(spent.micro / 1e6).toFixed(4)}); the rest were not tried. Retry the run to go on.`;
    for (const [key, max] of Object.entries(l.tokens ?? {})) {
      const used = spent.tokens.get(key) ?? 0;
      if (used >= max)
        return `Stopped at its ${key} token limit (${max.toLocaleString('en')}; used ${used.toLocaleString('en')}); the rest were not tried. Retry the run to go on.`;
    }
    return null;
  };

  const one = async (item: { key: string; input: I }) => {
    const itemStarted = new Date();
    await db.query("update ingest_run_items set status = 'running', started_at = $3 where run_id = $1 and key = $2", [
      runId,
      item.key,
      itemStarted,
    ]);
    const usage: UsageSink = async (u) => {
      await opts.usage(u);
      spent.micro += u.costMicroUsd;
      if (u.inputTokens)
        for (const key of [u.provider, `${u.provider}:${u.model}`])
          spent.tokens.set(key, (spent.tokens.get(key) ?? 0) + u.inputTokens);
      const cost = Math.ceil(u.costMicroUsd);
      await db.query(
        'update ingest_run_items set cost_micro_usd = cost_micro_usd + $3 where run_id = $1 and key = $2',
        [runId, item.key, cost],
      );
      await db.query(
        'update ingest_runs set cost_micro_usd = cost_micro_usd + $2, heartbeat_at = now() where id = $1',
        [runId, cost],
      );
    };
    try {
      const r = await handler(item.input, { runId, key: item.key, usage });
      const ids = [...new Set((r.sourceIds ?? []).filter((x): x is string => !!x))];
      await db.query(
        `update ingest_run_items set status = $3, outcome = $4, source_ids = $5::uuid[], detail = $6, finished_at = now()
          where run_id = $1 and key = $2`,
        [runId, item.key, r.skipped ? 'skipped' : 'done', r.outcome, ids, r.detail?.slice(0, 1000) ?? null],
      );
      if (ids.length && !r.skipped) await stampWorks(db, runId, ids, itemStarted);
      opts.log?.(`  ${item.key}: ${r.detail ?? r.outcome}`);
      streak.n = 0;
    } catch (err) {
      const code = errorCode(err);
      if (code === 'LIMIT_REACHED') {
        // An allowance shared by the items (Voyage tokens) is spent: this item was not wrong, it waits for a retry
        // with a new allowance, and no new item starts.
        await db.query(
          "update ingest_run_items set status = 'pending', started_at = null where run_id = $1 and key = $2",
          [runId, item.key],
        );
        if (!stopped) {
          stopped = true;
          note = `${message(err)} The rest were not tried. Retry the run to go on.`;
          opts.log?.(`  ${note}`);
        }
        return;
      }
      await db.query(
        `update ingest_run_items set status = 'failed', error_code = $3, error = $4, finished_at = now()
          where run_id = $1 and key = $2`,
        [runId, item.key, code, message(err)],
      );
      opts.log?.(`  ${item.key}: FAILED${code === 'FAILED' ? '' : ` (${code})`}: ${message(err).slice(0, 300)}`);
      streak.n = streak.n > 0 && streak.code === code ? streak.n + 1 : 1;
      streak.code = code;
    }
    await db.query('update ingest_runs set heartbeat_at = now() where id = $1', [runId]);
  };

  // Items are taken in order by `parallel` workers (1: one at a time). Each item is still its own row, cost and
  // result; "in a row" counts failures as they finish, and once the run stops no new item is started.
  let next = 0;
  const worker = async () => {
    while (!stopped && next < items.length) {
      const reached = limitReached();
      if (reached) {
        stopped = true;
        note = reached;
        opts.log?.(`  ${note}`);
        break;
      }
      await one(items[next++]!);
      if (!stopped && stopAfter > 0 && streak.n >= stopAfter) {
        stopped = true;
        note = `Stopped after ${streak.n} failures in a row (${streak.code}); the rest were not tried. Fix the cause, then retry the run.`;
        opts.log?.(`  ${note}`);
      }
    }
  };
  const parallel = Math.max(1, Math.min(opts.parallel ?? 1, items.length || 1));
  await Promise.all(Array.from({ length: parallel }, worker));

  const counts = await runCounts(db, runId);
  const status: RunStatus =
    counts.failed + counts.pending === 0 ? 'done' : counts.done + counts.skipped === 0 ? 'failed' : 'partial';
  const quality = await runQuality(db, runId);
  const errors = (
    await db.query<{ key: string; code: string; message: string }>(
      `select key, error_code as code, error as message from ingest_run_items
        where run_id = $1 and status = 'failed' order by finished_at limit ${MAX_ERRORS_KEPT}`,
      [runId],
    )
  ).rows;
  const cost = (
    await db.query<{ cost: string }>(
      `update ingest_runs set status = $2, counts = $3::jsonb, errors = $4::jsonb, quality = $5::jsonb, note = $6,
              finished_at = now(), heartbeat_at = now()
        where id = $1 returning cost_micro_usd as cost`,
      [runId, status, JSON.stringify(counts), JSON.stringify(errors), JSON.stringify(quality), note],
    )
  ).rows[0]!.cost;
  return {
    runId,
    status,
    counts,
    costMicroUsd: Number(cost),
    seconds: (Date.now() - started) / 1000,
    quality,
    errors,
    note,
  };
}

/** The works an item wrote, and the copies of them it fetched, point at the run that last wrote them. */
async function stampWorks(db: Db, runId: string, ids: string[], since: Date): Promise<void> {
  await db.query('update sources set load_run_id = $2 where id = any($1::uuid[])', [ids, runId]);
  await db.query(
    `update source_copies set load_run_id = $2
      where source_id = any($1::uuid[]) and (created_at >= $3 or fetched_at >= $3 or load_run_id is null)`,
    [ids, runId, since],
  );
}

export async function runCounts(db: Db, runId: string): Promise<RunCounts> {
  const rows = (
    await db.query<{ status: string; outcome: string | null; n: number }>(
      'select status, outcome, count(*)::int as n from ingest_run_items where run_id = $1 group by status, outcome',
      [runId],
    )
  ).rows;
  const counts: RunCounts = { items: 0, done: 0, skipped: 0, failed: 0, pending: 0, outcomes: {} };
  for (const r of rows) {
    counts.items += r.n;
    if (r.status === 'done') counts.done += r.n;
    else if (r.status === 'skipped') counts.skipped += r.n;
    else if (r.status === 'failed') counts.failed += r.n;
    else counts.pending += r.n; // pending, or running when the process died
    if (r.outcome) counts.outcomes[r.outcome] = (counts.outcomes[r.outcome] ?? 0) + r.n;
  }
  return counts;
}

/** What the run's works look like now: the measurements step 15 reports. */
export async function runQuality(db: Db, runId: string): Promise<RunQuality> {
  const r = (
    await db.query<{
      works: number;
      by_status: Record<string, number> | null;
      units: number;
      units_review: number;
      paragraphs: number;
      not_sure: number;
      not_embedded: number;
      scanned: number;
      acts_missing: number;
      duplicates: number;
    }>(
      `with w as (select distinct unnest(source_ids) as id from ingest_run_items
                   where run_id = $1 and status = 'done'),
            s as (select s.* from sources s join w on w.id = s.id),
            c as (select c.* from chunks c join w on w.id = c.source_id where c.status <> 'retired')
       select (select count(*) from s)::int as works,
              (select jsonb_object_agg(status, n) from (select status::text, count(*)::int n from s group by status) x) as by_status,
              (select count(*) from c)::int as units,
              (select count(*) from c where status = 'needs_review')::int as units_review,
              (select count(*) from c where source_type = 'judgment' and kind <> 'headnote')::int as paragraphs,
              (select count(*) from c where source_type = 'judgment' and kind <> 'headnote' and para_role = 'unknown')::int as not_sure,
              (select count(*) from c where embedding is null
                  and not exists (select 1 from chunks k where k.parent_id = c.id))::int as not_embedded,
              (select count(*) from s where scanned)::int as scanned,
              (select count(*) from s where type = 'act' and cardinality(missing_sections) > 0)::int as acts_missing,
              (select count(*) from duplicate_pairs d
                where d.verdict = 'open' and (d.keep_id in (select id from w) or d.other_id in (select id from w)))::int as duplicates`,
      [runId],
    )
  ).rows[0]!;
  return {
    works: r.works,
    byStatus: r.by_status ?? {},
    units: r.units,
    unitsNeedingReview: r.units_review,
    paragraphs: r.paragraphs,
    paragraphsNotSure: r.not_sure,
    unitsNotEmbedded: r.not_embedded,
    scanned: r.scanned,
    actsMissingSections: r.acts_missing,
    possibleDuplicates: r.duplicates,
  };
}

/** Runs still "running" that have not been heard from for 30 minutes: their process died. */
export async function markStopped(db: Db): Promise<number> {
  const r = await db.query(
    `update ingest_runs set status = 'stopped',
            note = coalesce(note, 'Not heard from for ${STALE_MINUTES} minutes: the process stopped. Retry the run to load what is left.')
      where status = 'running' and heartbeat_at < now() - interval '${STALE_MINUTES} minutes'`,
  );
  return r.rowCount ?? 0;
}

export interface RunRow {
  id: string;
  adapter: string;
  adapterVersion: string;
  args: Record<string, unknown>;
  status: RunStatus;
  startedBy: string;
  retryOf: string | null;
  counts: Partial<RunCounts>;
  quality: Partial<RunQuality>;
  errors: { key: string; code: string; message: string }[];
  costMicroUsd: number;
  startedAt: Date;
  finishedAt: Date | null;
  note: string | null;
}

/** The latest runs, newest first (stale "running" ones marked stopped first). */
export async function listRuns(db: Db, opts: { limit?: number; id?: string } = {}): Promise<RunRow[]> {
  await markStopped(db);
  return (
    await db.query<RunRow>(
      `select id, adapter, adapter_version as "adapterVersion", args, status, started_by as "startedBy",
              retry_of as "retryOf", counts, quality, errors, cost_micro_usd::float8 as "costMicroUsd",
              started_at as "startedAt", finished_at as "finishedAt", note
         from ingest_runs where ($1::uuid is null or id = $1) order by started_at desc limit $2`,
      [opts.id ?? null, opts.limit ?? 20],
    )
  ).rows;
}
