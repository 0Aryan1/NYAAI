/**
 * Ingestion stages 5–7 (LLD §6.1): label → embed → gate. Runs as nyaai_library on a shared source whose chunks
 * were written by stages 1–4. Idempotent: labels and embeddings already present are kept.
 *
 * - Label: judgment paragraphs the rules left unlabelled go to `labeller.roles` (Haiku, fixed answers); anything
 *   still unclear stays 'unknown'. A paragraph the rules guessed is the holding needs the labeller to agree (two
 *   keys, `SECOND_KEY`). Without the labeller (no key, or it fails) they are 'unknown', and the source is
 *   still finished; `relabelSource` asks again later.
 * - Embed: Voyage `voyage-law-2` on `header + text`. A section split into children is searched through its
 *   children, so the parent is not embedded (it is still what the writer receives, LLD §7.5).
 * - Gate (LLD §6.6): required labels; official origin → live (plus a "sample this source" item for the library
 *   editor); Indian Kanoon, a scan, or an open catalogue disagreement (metadata_checks) → provisional ("not yet
 *   reviewed"); a chunk missing required labels → needs_review.
 * - Identifiers (library step 7): citations, links and Act numbers in one standard form; the work's and units'
 *   addresses (`identifiers.ts`).
 * - Duplicates (library step 6): the source is checked against the whole library; a possible second copy is put to
 *   the editor (`duplicates.ts`).
 */
import { randomBytes } from 'node:crypto';
import type pg from 'pg';
import { z } from 'zod';
import { PROMPTS, fence } from '@nyaai/prompts';
import type { IngestStage } from '@nyaai/shared';
import type { Gateway } from '../llm-gateway/index.ts';
import type { Voyage } from '../voyage/index.ts';
import { toVector } from '../voyage/index.ts';
import { skipOptionalStep } from '../../jobs/deadline.ts';
import type { UsageSink } from '../usage/index.ts';
import { checkDuplicates } from './duplicates.ts';
import { assignIdentifiers } from './identifiers.ts';
import { checkOpinions } from './opinions.ts';

const OFFICIAL = new Set(['india_code', 'egazette', 'court_site', 'admin']);
export const LABEL_BATCH_CHARS = 24_000;

/**
 * The labeller's answer ($2) as the label to store, with two keys for the court's own holding (migration 0033): where
 * the wording rules guessed `holding` (`rule_role`), the paragraph is the holding only if the labeller, not shown that
 * guess, also calls it the court's own (holding or discussion; its answer is kept); otherwise "not sure". A SQL
 * expression for an update of `chunks`.
 */
export const SECOND_KEY = `case when chunks.rule_role = 'holding' and $2::text not in ('holding', 'discussion')
  then 'unknown'::para_role else $2::para_role end`;
const LABEL_PARA_CHARS = 4_000;

export const Labels = z.object({
  labels: z.array(
    z.object({
      id: z.string(),
      role: z.enum(['facts', 'arguments', 'lower_court_summary', 'discussion', 'holding', 'unknown']),
    }),
  ),
});

export interface FinishDeps {
  library: pg.Pool;
  voyage: Voyage;
  gateway: Gateway | null;
  usage: UsageSink;
  embedModel: string;
  progress?: (stage: IngestStage) => Promise<void> | void;
  /**
   * Keep an official source provisional ("not yet reviewed") instead of live. Set for sources the gap lookup found
   * by itself: the text is official, but which Act (and which edition) was picked has not been checked by a person.
   */
  provisional?: boolean;
}

export interface FinishResult {
  labelled: number;
  embedded: number;
  needsReview: number;
  status: 'live' | 'provisional' | 'needs_review';
}

interface ChunkRow {
  id: string;
  kind: string;
  header: string | null;
  text: string;
  source_type: string;
  act_name: string | null;
  section: string | null;
  article: string | null;
  court: string | null;
  decided_on: Date | null;
  para_no: string | null;
  para_role: string | null;
  has_children: boolean;
  embedded: boolean;
}

/** Required labels per chunk (LLD §6.6). Returns what is missing. */
function missingLabels(
  c: Pick<ChunkRow, 'source_type' | 'kind' | 'act_name' | 'section' | 'article' | 'court' | 'decided_on' | 'para_no'>,
): string[] {
  const missing: string[] = [];
  if (c.source_type === 'act' && (!c.act_name || !c.section)) missing.push('act and section');
  if (c.source_type === 'constitution' && !c.article) missing.push('article');
  if (c.source_type === 'judgment' && c.kind !== 'headnote') {
    if (!c.court) missing.push('court');
    if (!c.decided_on) missing.push('date');
    if (!c.para_no) missing.push('paragraph number');
  }
  return missing;
}

export async function finishSource(sourceId: string, deps: FinishDeps): Promise<FinishResult> {
  const { library } = deps;
  const src = (
    await library.query<{ id: string; origin: string; type: string; college_id: string; held: boolean }>(
      `select id, origin, type, college_id,
              scanned or exists (select 1 from metadata_checks m where m.source_id = s.id and m.verdict = 'open') as held
         from sources s where id = $1`,
      [sourceId],
    )
  ).rows[0];
  if (!src) throw new Error(`source ${sourceId} not found`);
  const chunks = (
    await library.query<ChunkRow>(
      `select c.id, c.kind, c.header, c.text, c.source_type, c.act_name, c.section, c.article, c.court, c.decided_on, c.para_no, c.para_role,
              exists (select 1 from chunks k where k.parent_id = c.id) as has_children, c.embedding is not null as embedded
         from chunks c where c.source_id = $1 order by c.seq`,
      [sourceId],
    )
  ).rows;

  // 5. Label: judgment paragraphs the rules could not place.
  const unlabelled = chunks.filter(
    (c) => c.source_type === 'judgment' && c.kind !== 'headnote' && c.para_role === null,
  );
  // Labelling helps but is not one of the checks: if the labeller cannot be reached (an outage, no credits), the
  // paragraphs it did not answer become 'unknown' below (the safe side) and the source is still finished, so it is
  // not left invisible in "processing". `pnpm library relabel` asks again later. A job's time limit still stops it.
  let labelled = 0;
  if (deps.gateway && unlabelled.length)
    try {
      labelled = await labelParagraphs(sourceId, unlabelled, { ...deps, gateway: deps.gateway });
    } catch (err) {
      skipOptionalStep('Labelling the paragraphs', err);
    }
  // Without the labeller (no key), unplaced paragraphs are honestly 'unknown'.
  for (const c of chunks.filter((c) => c.source_type === 'judgment' && c.kind !== 'headnote' && c.para_role === null)) {
    await library.query("update chunks set para_role = 'unknown' where id = $1", [c.id]);
    c.para_role = 'unknown';
  }

  // 6. Embed.
  await deps.progress?.('indexing');
  const toEmbed = chunks.filter((c) => !c.embedded && !c.has_children);
  let embedded = 0;
  for (const batch of batchByChars(toEmbed, 200_000)) {
    const vectors = await deps.voyage.embed(
      batch.map((c) => `${c.header ?? ''}\n${c.text}`),
      'document',
      'embed.library',
    );
    for (let i = 0; i < batch.length; i++) {
      await library.query('update chunks set embedding = $2::vector, embed_model = $3 where id = $1', [
        batch[i]!.id,
        toVector(vectors[i]!),
        deps.embedModel,
      ]);
      embedded++;
    }
  }

  // Who wrote which opinion (migration 0034): self-checks, then the labeller's own reading when more than one judge
  // sat. Until both agree no paragraph counts as the majority; a failure here never fails the load.
  if (src.type === 'judgment')
    try {
      await checkOpinions(sourceId, { library, gateway: deps.gateway, usage: deps.usage });
    } catch (err) {
      skipOptionalStep('Checking who wrote which opinion', err);
    }

  // 7. Gate.
  // A scan (reading errors) or a citation the catalogue and the document disagree on (step 13) waits for the editor.
  const official = OFFICIAL.has(src.origin) && !deps.provisional && !src.held;
  const goodStatus = official ? 'live' : 'provisional';
  let needsReview = 0;
  for (const c of chunks) {
    const missing = missingLabels(c);
    if (missing.length) needsReview++;
    await library.query('update chunks set status = $2 where id = $1', [
      c.id,
      missing.length ? 'needs_review' : goodStatus,
    ]);
  }
  const status = needsReview === chunks.length ? 'needs_review' : goodStatus;
  await library.query('update sources set status = $2 where id = $1', [sourceId, status]);

  // Review items for the library editor (one open item per kind per source).
  const items: { kind: string; priority: number }[] = [{ kind: 'provisional_source', priority: official ? 3 : 2 }];
  if (src.type === 'judgment') items.push({ kind: 'role_sample', priority: 2 });
  for (const it of items) {
    await library.query(
      `insert into review_queue (college_id, kind, ref_id, priority)
       select global_college(), $1, $2, $3
        where not exists (select 1 from review_queue where ref_id = $2 and kind = $1 and state in ('open', 'in_progress'))`,
      [it.kind, sourceId, it.priority],
    );
  }
  // Its identifiers in one standard form, its address and its units' addresses (step 7); then the duplicate check,
  // which compares identifiers.
  try {
    await assignIdentifiers(library, sourceId);
  } catch (err) {
    skipOptionalStep('Recording the identifiers', err);
  }
  // Is it a second copy of a work already held (the same file, paragraphs, citation, parties and date, or Act)? The
  // editor is asked; nothing is merged. A failure here does not undo the load: `pnpm library duplicates` sweeps again.
  try {
    await checkDuplicates(library, { sourceId });
  } catch (err) {
    skipOptionalStep('The duplicate check', err);
  }
  await deps.progress?.(status === 'needs_review' ? 'needs_review' : 'live');
  return { labelled, embedded, needsReview, status };
}

/** The labeller on these paragraphs; each one's role is written as soon as its batch is answered. */
async function labelParagraphs(
  sourceId: string,
  paragraphs: Pick<ChunkRow, 'id' | 'text' | 'para_role'>[],
  deps: { library: pg.Pool; gateway: Gateway; usage: UsageSink },
): Promise<number> {
  let labelled = 0;
  const { ctx, at } = await labelContext(deps.library, sourceId);
  for (const batch of batchByChars(paragraphs, LABEL_BATCH_CHARS)) {
    const asked = batch.map((c) => ({ id: c.id, text: c.text, ...at.get(c.id) }));
    const r = await deps.gateway.run(
      { prompt: PROMPTS['labeller.roles'], schema: Labels, task: labelTask(asked, ctx) },
      deps.usage,
    );
    const byId = new Map(r.data.labels.map((l) => [l.id, l.role]));
    for (const c of batch) {
      const answer = byId.get(c.id) ?? 'unknown';
      const role = (
        await deps.library.query<{ para_role: string }>(
          `update chunks set para_role = ${SECOND_KEY} where id = $1 returning para_role`,
          [c.id, answer],
        )
      ).rows[0]!.para_role;
      c.para_role = role;
      labelled++;
    }
  }
  return labelled;
}

export type RelabelResult =
  | { kind: 'relabelled'; asked: number; placed: number }
  | { kind: 'skipped'; reason: 'labels_checked' | 'not_a_judgment' | 'nothing_unsure' };

/**
 * Asks the labeller again about a judgment's "not sure" paragraphs: for sources finished while the labeller was
 * unavailable (no key or no credits), which got 'unknown' and are not asked again by `finishSource`. Only labels
 * change: status, embeddings and review items stay as they are, so an approval is never undone. Skipped once the
 * editor has pressed "Labels checked" (her labels win); a label she changed without pressing it cannot be told
 * apart, so run this before she starts on the judgment. A paragraph still unclear stays 'unknown'.
 */
export async function relabelSource(
  sourceId: string,
  deps: { library: pg.Pool; gateway: Gateway; usage: UsageSink },
): Promise<RelabelResult> {
  const src = (
    await deps.library.query<{ type: string; roles_sampled: boolean }>(
      'select type, roles_sampled from sources where id = $1',
      [sourceId],
    )
  ).rows[0];
  if (!src) throw new Error(`source ${sourceId} not found`);
  if (src.type !== 'judgment') return { kind: 'skipped', reason: 'not_a_judgment' };
  if (src.roles_sampled) return { kind: 'skipped', reason: 'labels_checked' };
  const unsure = (
    await deps.library.query<Pick<ChunkRow, 'id' | 'text' | 'para_role'>>(
      "select id, text, para_role from chunks where source_id = $1 and kind <> 'headnote' and para_role = 'unknown' order by seq",
      [sourceId],
    )
  ).rows;
  if (!unsure.length) return { kind: 'skipped', reason: 'nothing_unsure' };
  await labelParagraphs(sourceId, unsure, deps);
  return { kind: 'relabelled', asked: unsure.length, placed: unsure.filter((c) => c.para_role !== 'unknown').length };
}

/** A paragraph as the labeller is asked about it: its chunk id and text, and where it sits when known. */
export interface LabelParagraph {
  id: string;
  text: string;
  paraNo?: string | null;
  opinion?: string | null;
  /** 1-based order among the judgment's paragraphs. */
  position?: number;
}

export interface LabelContext {
  title: string;
  /** How many paragraphs the judgment has (headnotes aside). */
  total: number;
}

/**
 * Where each paragraph of a judgment sits (labeller v2, step 11): its order among the judgment's paragraphs, its
 * number and its opinion, so the labeller can tell the opening narrative from the reasoning and the final order.
 */
export async function labelContext(
  db: Pick<pg.Pool, 'query'>,
  sourceId: string,
): Promise<{ ctx: LabelContext; at: Map<string, Omit<LabelParagraph, 'id' | 'text'>> }> {
  const s = (await db.query<{ title: string }>('select title from sources where id = $1', [sourceId])).rows[0];
  const rows = (
    await db.query<{ id: string; para_no: string | null; opinion: string | null }>(
      // The reader's opinion (migration 0034): the stored one is 'unknown' until confirmed, but it is still the best hint.
      "select id, para_no, coalesce(read_opinion, opinion) as opinion from chunks where source_id = $1 and kind <> 'headnote' order by seq",
      [sourceId],
    )
  ).rows;
  return {
    ctx: { title: s?.title ?? '', total: rows.length },
    at: new Map(rows.map((r, i) => [r.id, { position: i + 1, paraNo: r.para_no, opinion: r.opinion }])),
  };
}

/**
 * The labeller's task for some paragraphs of one judgment, each fenced with its chunk id and where it sits (shared by
 * the online, batch and scoring paths, so what is scored is what runs).
 */
export function labelTask(paragraphs: LabelParagraph[], ctx?: LabelContext): string {
  const boundary = randomBytes(6).toString('hex');
  const where = (c: LabelParagraph) =>
    [
      c.position && ctx ? `position ${c.position} of ${ctx.total}` : null,
      c.paraNo ? `para ${c.paraNo}` : null,
      c.opinion && c.opinion !== 'majority' ? `${c.opinion.replace(/_/g, ' ')} opinion` : null,
    ]
      .filter(Boolean)
      .join(' · ');
  return [
    ctx ? `Judgment: ${ctx.title.replace(/[\r\n]+/g, ' ').slice(0, 200)} (${ctx.total} paragraphs)` : null,
    'Label each paragraph. Answer with one label per paragraph id.',
    ...paragraphs.map((c) => {
      const w = where(c);
      return fence(`paragraph id=${c.id}${w ? ` · ${w}` : ''}`, c.text.slice(0, LABEL_PARA_CHARS), boundary);
    }),
  ]
    .filter((x): x is string => x !== null)
    .join('\n');
}

export function batchByChars<T extends { text: string }>(items: T[], maxChars: number): T[][] {
  const out: T[][] = [];
  let cur: T[] = [];
  let size = 0;
  for (const it of items) {
    const n = Math.min(it.text.length, LABEL_PARA_CHARS * 4) + 200;
    if (cur.length && size + n > maxChars) {
      out.push(cur);
      cur = [];
      size = 0;
    }
    cur.push(it);
    size += n;
  }
  if (cur.length) out.push(cur);
  return out;
}
