/**
 * How good is the paragraph labeller? (library plan step 11.) The answer key is the judgments whose labels the
 * library editor checked (`roles_sampled`): the labeller is asked about every paragraph of them, without seeing her
 * labels, and its answers are compared with hers. Nothing in the library changes.
 *
 * What matters most is the dangerous mistake: calling facts, a party's argument or a lower court's view the court's
 * own reasoning or holding, because check C7 lets a "held" line rest on those labels. Saying "not sure" costs only a
 * paragraph the checks will not use.
 */
import { ruleRole } from '@nyaai/legal';
import { PROMPTS, type PromptDefinition } from '@nyaai/prompts';
import type pg from 'pg';
import type { Gateway } from '../llm-gateway/index.ts';
import type { UsageSink } from '../usage/index.ts';
import { LABEL_BATCH_CHARS, Labels, batchByChars, labelTask, type LabelParagraph } from './finish.ts';

/**
 * Labeller v1 (before step 11), kept only to compare against: the same task without the judgment's name or the
 * paragraphs' places. Never used to label the library.
 */
const LABELLER_V1: PromptDefinition = {
  ...PROMPTS['labeller.roles'],
  version: '1',
  system: [
    'You label paragraphs of an Indian court judgment by their role. Allowed roles:',
    '- facts: the narrative of what happened between the parties, before the court reasons about it;',
    '- arguments: what counsel or a party submitted, contended or urged;',
    '- lower_court_summary: what a lower court or tribunal held or found;',
    "- discussion: the court's own reasoning, analysis of law or precedent;",
    "- holding: the court's own decision on the point, or its final order;",
    '- unknown: you are not sure, or the paragraph is a quotation, a list of cases, or procedure.',
    'Prefer unknown over a guess. A paragraph that only reports a party’s view is never holding.',
    PROMPTS['labeller.roles'].system.slice(PROMPTS['labeller.roles'].system.lastIndexOf('\n') + 1),
  ].join('\n'),
};

const COURT_OWN = new Set(['discussion', 'holding']);
const NOT_COURT = new Set(['facts', 'arguments', 'lower_court_summary']);

export interface LabelScore {
  promptVersion: string;
  judgments: number;
  paragraphs: number;
  /** Of the paragraphs she gave a role (not "unknown"), how many the labeller gave the same role. */
  agree: number;
  labelled: number;
  /** The labeller said "unknown" where she gave a role. */
  unsure: number;
  /** The labeller called facts, arguments or a lower court's view the court's own reasoning or holding. */
  dangerous: number;
  /** Rows: her role; columns: the labeller's. */
  confusion: Record<string, Record<string, number>>;
  /** Each dangerous mistake, to read. */
  dangerousExamples: { title: string; paraNo: string | null; gold: string; got: string; text: string }[];
  costMicroUsd: number;
}

export async function scoreLabeller(
  db: pg.Pool,
  gateway: Gateway,
  usage: UsageSink,
  opts: { limitJudgments?: number; exclude?: string[]; v1?: boolean } = {},
): Promise<LabelScore> {
  const prompt = opts.v1 ? LABELLER_V1 : PROMPTS['labeller.roles'];
  const sources = (
    await db.query<{ id: string; title: string }>(
      `select s.id, s.title from sources s
        where s.type = 'judgment' and s.roles_sampled and s.status <> 'retired' and not (s.id = any($2::uuid[]))
        order by s.created_at limit $1`,
      [opts.limitJudgments ?? 1000, opts.exclude ?? []],
    )
  ).rows;
  let cost = 0;
  const counting: UsageSink = async (u) => {
    cost += u.costMicroUsd ?? 0;
    await usage({ ...u, purpose: 'eval.labeller' });
  };
  const confusion: LabelScore['confusion'] = {};
  const examples: LabelScore['dangerousExamples'] = [];
  let paragraphs = 0,
    agree = 0,
    labelled = 0,
    unsure = 0,
    dangerous = 0;
  for (const s of sources) {
    const rows = (
      await db.query<LabelParagraph & { gold: string }>(
        `select c.id, c.text, c.para_role as gold, c.para_no as "paraNo", c.opinion
           from chunks c where c.source_id = $1 and c.kind <> 'headnote' and c.status <> 'retired' order by c.seq`,
        [s.id],
      )
    ).rows;
    // The labeller sees the case, positions and opinions, but none of her labels.
    const asked = rows.map((r, i) => ({
      id: r.id,
      text: r.text,
      paraNo: r.paraNo,
      opinion: r.opinion,
      position: i + 1,
    }));
    const answers = new Map<string, string>();
    for (const group of batchByChars(asked, LABEL_BATCH_CHARS)) {
      const r = await gateway.run(
        {
          prompt,
          schema: Labels,
          task: opts.v1
            ? labelTask(group.map((g) => ({ id: g.id, text: g.text })))
            : labelTask(group, { title: s.title, total: rows.length }),
        },
        counting,
      );
      for (const l of r.data.labels) answers.set(l.id, l.role);
    }
    for (const r of rows) {
      const got = answers.get(r.id) ?? 'unknown';
      paragraphs++;
      (confusion[r.gold] ??= {})[got] = (confusion[r.gold]![got] ?? 0) + 1;
      if (r.gold === 'unknown') continue;
      labelled++;
      if (got === r.gold) agree++;
      else if (got === 'unknown') unsure++;
      if (NOT_COURT.has(r.gold) && COURT_OWN.has(got)) {
        dangerous++;
        examples.push({ title: s.title, paraNo: r.paraNo ?? null, gold: r.gold, got, text: r.text });
      }
    }
  }
  return {
    promptVersion: prompt.version,
    judgments: sources.length,
    paragraphs,
    agree,
    labelled,
    unsure,
    dangerous,
    confusion,
    dangerousExamples: examples,
    costMicroUsd: cost,
  };
}

export interface RuleScore {
  judgments: number;
  paragraphs: number;
  /** Paragraphs the rules gave a role (the rest go to the labeller). */
  fired: number;
  /** Of those, the same role as the editor's (holding and discussion count as the same: both the court's own). */
  agree: number;
  /** The rules called facts, arguments or a lower court's view the court's own holding. */
  dangerous: number;
  confusion: Record<string, Record<string, number>>;
  dangerousExamples: { title: string; paraNo: string | null; gold: string; got: string; text: string }[];
}

/**
 * The free wording rules (`ruleRole`, packages/legal) scored against the same answer key, so a change to a rule, or
 * a new kind of judgment, shows at once. No AI is asked; nothing changes. The stored text no longer marks which parts
 * were set-off quotations, so the rules see whole paragraphs here (stricter than on loading).
 */
export async function scoreRules(db: pg.Pool, opts: { exclude?: string[] } = {}): Promise<RuleScore> {
  const rows = (
    await db.query<{ source_id: string; title: string; para_no: string | null; text: string; role: string }>(
      `select c.source_id, s.title, c.para_no, c.text, c.para_role::text as role
         from chunks c join sources s on s.id = c.source_id
        where s.type = 'judgment' and s.roles_sampled and s.status <> 'retired' and not (s.id = any($1::uuid[]))
          and c.kind <> 'headnote' and c.para_role is not null and c.para_role <> 'unknown'
        order by s.created_at, c.seq`,
      [opts.exclude ?? []],
    )
  ).rows;
  const confusion: RuleScore['confusion'] = {};
  const examples: RuleScore['dangerousExamples'] = [];
  let fired = 0,
    agree = 0,
    dangerous = 0;
  for (const r of rows) {
    const got = ruleRole(r.text);
    if (!got) continue;
    fired++;
    (confusion[r.role] ??= {})[got] = (confusion[r.role]![got] ?? 0) + 1;
    if (got === r.role || (COURT_OWN.has(got) && COURT_OWN.has(r.role))) agree++;
    else if (COURT_OWN.has(got) && NOT_COURT.has(r.role)) {
      dangerous++;
      examples.push({ title: r.title, paraNo: r.para_no, gold: r.role, got, text: r.text.slice(0, 300) });
    }
  }
  return {
    judgments: new Set(rows.map((r) => r.source_id)).size,
    paragraphs: rows.length,
    fired,
    agree,
    dangerous,
    confusion,
    dangerousExamples: examples,
  };
}
