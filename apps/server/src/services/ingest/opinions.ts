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
import { checkOpinionReading, compareReadings, opinionParts, type OpinionReading } from '@nyaai/legal';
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

export async function checkOpinions(
  sourceId: string,
  deps: { library: Db; gateway: Gateway | null; usage: UsageSink },
): Promise<OpinionCheckResult> {
  const { library } = deps;
  const src = (
    await library.query<{
      type: string;
      title: string;
      bench: string[] | null;
      roles_sampled: boolean;
      opinions_note: { second?: OpinionReading | null; textsHash?: string; promptVersion?: string | null } | null;
    }>('select type, title, bench, roles_sampled, opinions_note from sources where id = $1', [sourceId])
  ).rows[0];
  if (!src) throw new Error(`source ${sourceId} not found`);
  if (src.type !== 'judgment') return { status: 'not_a_judgment', problems: [], asked: false };
  // The editor checked this judgment's paragraphs, their opinions and judges included: hers is the last word.
  if (src.roles_sampled) {
    await recordOpinionCheck(library, sourceId, 'confirmed', {
      ...src.opinions_note,
      problems: [],
      confirmedBy: 'editor',
    });
    return { status: 'confirmed', problems: [], asked: false };
  }
  const paras = (
    await library.query<{ para_no: string | null; read_opinion: string | null; judge: string | null; text: string }>(
      "select para_no, read_opinion, judge, text from chunks where source_id = $1 and kind <> 'headnote' order by seq",
      [sourceId],
    )
  ).rows;
  const summary =
    (
      await library.query<{ text: string }>(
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

  let status: OpinionCheck;
  let problems = checkOpinionReading(bench, parts).map((p) => p.detail);
  let second: OpinionReading | null = null;
  let asked = false;
  if (problems.length) status = 'flagged';
  else if (bench.length === 1 && parts.length === 1) status = 'confirmed';
  else if (keptSecond) {
    // The same paragraphs were read before by this prompt version: compare again, nothing asked.
    second = keptSecond;
    problems = compareReadings(parts, second, bench);
    status = problems.length ? 'flagged' : 'confirmed';
  } else if (!deps.gateway) status = 'pending';
  else {
    try {
      asked = true;
      const r = await deps.gateway.run(
        {
          prompt,
          schema: OpinionReadingSchema,
          task: opinionsTask(
            src.title,
            bench,
            summary,
            paras.map((p, i) => ({ position: i + 1, paraNo: p.para_no, text: p.text })),
          ),
        },
        deps.usage,
      );
      second = r.data;
      problems = compareReadings(parts, second, bench);
      status = problems.length ? 'flagged' : 'confirmed';
    } catch (err) {
      skipOptionalStep('The second reading of who wrote which opinion', err);
      status = 'pending';
    }
  }
  await recordOpinionCheck(library, sourceId, status, {
    problems,
    second,
    textsHash,
    promptVersion: second ? prompt.version : null,
  });
  return { status, problems, asked };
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
