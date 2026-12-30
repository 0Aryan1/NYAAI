/**
 * Who wrote which opinion, checked before any paragraph counts as the majority (migration 0034; decision 2026-12-30).
 *
 * The opinion reader's answer is kept in chunks.read_opinion. `checkOpinions` decides whether chunks.opinion may carry
 * it:
 * 1. self-checks any correct reading must pass (`checkOpinionReading`): a failure flags the judgment, and the
 *    labeller is not asked (it would only cost);
 * 2. one judge and one opinion: nothing else to read, confirmed;
 * 3. otherwise the labeller reads the reporter's summary and the opening of every paragraph, never the first reading
 *    (`opinions.read`), and the two must agree (`compareReadings`). Its reading is kept in sources.opinions_note with
 *    a fingerprint of the paragraphs it read: a later check (free, or after a resplit) compares against it again
 *    while the text and prompt version are the same, and asks afresh only when either has changed.
 * Confirmed: chunks.opinion = read_opinion. Flagged (a check failed, the readings differ) or pending (no labeller, or
 * it could not be reached): every paragraph's opinion is 'unknown', so C7 lets none of it support "held". A failure of
 * the labeller never fails the load. Run as the library role.
 */
import { createHash, randomBytes } from 'node:crypto';
import type pg from 'pg';
import { z } from 'zod';
import {
  checkOpinionReading,
  compareReadings,
  opinionParts,
  type OpinionPart,
  type OpinionReading,
} from '@nyaai/legal';
import { PROMPTS, fence } from '@nyaai/prompts';
import type { Gateway } from '../llm-gateway/index.ts';
import type { UsageSink } from '../usage/index.ts';
import { skipOptionalStep } from '../../jobs/deadline.ts';

type Db = pg.Pool | pg.PoolClient;

export const OpinionReadingSchema = z.object({
  opinions: z
    .array(
      z.object({
        startsAt: z.number().int().min(1),
        author: z.string().nullable(),
        kind: z.enum(['majority', 'concurring', 'dissent', 'separate', 'order']),
      }),
    )
    .max(40),
  noSingleMajority: z.boolean(),
  unsure: z.boolean(),
});

const OPENING_CHARS = 220;
const SUMMARY_CHARS = 6_000;
const MAX_TASK_CHARS = 120_000;

export type OpinionCheck = 'confirmed' | 'flagged' | 'pending';

export interface OpinionCheckResult {
  status: OpinionCheck | 'not_a_judgment';
  /** What failed or differed (empty when confirmed). */
  problems: string[];
  /** The labeller was asked. */
  asked: boolean;
}

/** The second reading's task: the Bench, the reporter's summary and each paragraph's opening, as untrusted data. */
export function opinionsTask(
  title: string,
  bench: string[],
  summary: string | null,
  openings: { position: number; paraNo: string | null; text: string }[],
): string {
  const boundary = randomBytes(6).toString('hex');
  let lines = openings.map(
    (o) =>
      `${o.position}.${o.paraNo ? ` [para ${o.paraNo}]` : ''} ${o.text.replace(/\s+/g, ' ').slice(0, OPENING_CHARS)}`,
  );
  // A very long judgment: shorter openings rather than leaving paragraphs out (a missed start would be a gap).
  while (lines.join('\n').length > MAX_TASK_CHARS && lines.some((l) => l.length > 80))
    lines = lines.map((l) => l.slice(0, Math.max(80, Math.floor(l.length * 0.75))));
  return [
    `Judgment: ${title.replace(/[\r\n]+/g, ' ').slice(0, 200)} (${openings.length} paragraphs)`,
    `Bench: ${bench.length ? bench.join('; ') : 'not known'}`,
    summary ? fence("reporter's summary", summary.slice(0, SUMMARY_CHARS), boundary) : "No reporter's summary.",
    fence('paragraph openings, by position', lines.join('\n'), boundary),
    'List the opinions: where each begins (position), its author and its kind.',
  ].join('\n');
}

/**
 * What a judgment's opinion check needs, before anyone is asked. Decided at once (and recorded) when the editor
 * checked it, a self-check fails, one judge wrote one opinion, or a second reading of the same text by this prompt
 * version is kept; otherwise the question for the second reader (`ask`), which the caller sends online or in a batch
 * and gives back to `applySecondReading`. Both ways follow the same rules.
 */
export type OpinionStep =
  | { kind: 'not_a_judgment' }
  | { kind: 'decided'; status: OpinionCheck; problems: string[] }
  | { kind: 'ask'; task: string; parts: OpinionPart[]; bench: string[]; textsHash: string };

export async function prepareOpinionCheck(db: Db, sourceId: string): Promise<OpinionStep> {
  const src = (
    await db.query<{
      type: string;
      title: string;
      bench: string[] | null;
      roles_sampled: boolean;
      opinions_note: { second?: OpinionReading | null; textsHash?: string; promptVersion?: string | null } | null;
    }>('select type, title, bench, roles_sampled, opinions_note from sources where id = $1', [sourceId])
  ).rows[0];
  if (!src) throw new Error(`source ${sourceId} not found`);
  if (src.type !== 'judgment') return { kind: 'not_a_judgment' };
  // The editor checked this judgment's paragraphs, their opinions and judges included: hers is the last word.
  if (src.roles_sampled) {
    await recordOpinionCheck(db, sourceId, 'confirmed', { ...src.opinions_note, problems: [], confirmedBy: 'editor' });
    return { kind: 'decided', status: 'confirmed', problems: [] };
  }
  const paras = (
    await db.query<{ para_no: string | null; read_opinion: string | null; judge: string | null; text: string }>(
      "select para_no, read_opinion, judge, text from chunks where source_id = $1 and kind <> 'headnote' order by seq",
      [sourceId],
    )
  ).rows;
  const summary =
    (
      await db.query<{ text: string }>(
        "select text from chunks where source_id = $1 and kind = 'headnote' order by seq limit 1",
        [sourceId],
      )
    ).rows[0]?.text ?? null;
  const bench = src.bench ?? [];
  const parts = opinionParts(paras.map((p) => ({ opinion: p.read_opinion, judge: p.judge })));
  const prompt = PROMPTS['opinions.read'];
  const textsHash = createHash('sha256')
    .update(paras.map((p) => p.text).join('\u0000'))
    .digest('hex');
  const kept = src.opinions_note;
  const keptSecond =
    kept?.second && kept.textsHash === textsHash && kept.promptVersion === prompt.version ? kept.second : null;

  const decide = async (status: OpinionCheck, problems: string[], second: OpinionReading | null) => {
    await recordOpinionCheck(db, sourceId, status, {
      problems,
      second,
      textsHash,
      promptVersion: second ? prompt.version : null,
    });
    return { kind: 'decided' as const, status, problems };
  };
  const failed = checkOpinionReading(bench, parts).map((p) => p.detail);
  if (failed.length) return decide('flagged', failed, null);
  if (bench.length === 1 && parts.length === 1) return decide('confirmed', [], null);
  if (keptSecond) {
    // The same paragraphs were read before by this prompt version: compare again, nothing asked.
    const problems = compareReadings(parts, keptSecond, bench);
    return decide(problems.length ? 'flagged' : 'confirmed', problems, keptSecond);
  }
  return {
    kind: 'ask',
    task: opinionsTask(
      src.title,
      bench,
      summary,
      paras.map((p, i) => ({ position: i + 1, paraNo: p.para_no, text: p.text })),
    ),
    parts,
    bench,
    textsHash,
  };
}

/** The second reader's answer, compared with the first reading and recorded. */
export async function applySecondReading(
  db: Db,
  sourceId: string,
  step: Extract<OpinionStep, { kind: 'ask' }>,
  second: OpinionReading,
): Promise<{ status: OpinionCheck; problems: string[] }> {
  const problems = compareReadings(step.parts, second, step.bench);
  const status: OpinionCheck = problems.length ? 'flagged' : 'confirmed';
  await recordOpinionCheck(db, sourceId, status, {
    problems,
    second,
    textsHash: step.textsHash,
    promptVersion: PROMPTS['opinions.read'].version,
  });
  return { status, problems };
}

/** Waiting for a second reading: every paragraph's opinion stays 'unknown'. */
export async function markOpinionsPending(
  db: Db,
  sourceId: string,
  step: Extract<OpinionStep, { kind: 'ask' }>,
): Promise<void> {
  await recordOpinionCheck(db, sourceId, 'pending', {
    problems: [],
    second: null,
    textsHash: step.textsHash,
    promptVersion: null,
  });
}

export async function checkOpinions(
  sourceId: string,
  deps: { library: Db; gateway: Gateway | null; usage: UsageSink },
): Promise<OpinionCheckResult> {
  const { library } = deps;
  const step = await prepareOpinionCheck(library, sourceId);
  if (step.kind === 'not_a_judgment') return { status: 'not_a_judgment', problems: [], asked: false };
  if (step.kind === 'decided') return { status: step.status, problems: step.problems, asked: false };
  if (!deps.gateway) {
    await markOpinionsPending(library, sourceId, step);
    return { status: 'pending', problems: [], asked: false };
  }
  try {
    const r = await deps.gateway.run(
      { prompt: PROMPTS['opinions.read'], schema: OpinionReadingSchema, task: step.task },
      deps.usage,
    );
    return { ...(await applySecondReading(library, sourceId, step, r.data)), asked: true };
  } catch (err) {
    skipOptionalStep('The second reading of who wrote which opinion', err);
    await markOpinionsPending(library, sourceId, step);
    return { status: 'pending', problems: [], asked: true };
  }
}

/** The verdict, and the opinions the paragraphs carry because of it. */
export async function recordOpinionCheck(
  db: Db,
  sourceId: string,
  status: OpinionCheck,
  note: Record<string, unknown>,
): Promise<void> {
  await db.query('update sources set opinions_check = $2, opinions_note = $3::jsonb where id = $1', [
    sourceId,
    status,
    JSON.stringify({ ...note, checkedAt: new Date().toISOString() }),
  ]);
  await db.query(
    `update chunks set opinion = case when $2 = 'confirmed' then read_opinion else 'unknown'::opinion_type end
      where source_id = $1 and read_opinion is not null`,
    [sourceId, status],
  );
}
