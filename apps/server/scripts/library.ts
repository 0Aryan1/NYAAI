/**
 * Library CLI (development and library-editor support). Runs as nyaai_library, like the worker.
 *   pnpm library finish --all                 stages 5–7 (label, embed, gate) for every source still processing
 *   pnpm library finish --source <uuid>       the same for one source
 * Claude is never asked live while loading unless a command is given --live (owner, 2027-01-02): a load's labels and
 * opinion checks wait for a batch at half price (relabel --all --batch, opinions --batch); --no-label is the default.
 *   pnpm library finish … --no-label          without the online labeller: paragraphs the rules could not place
 *                                             stay "not sure" for `relabel --batch` (half price); embedding only
 *   pnpm library relabel (--all | --source <uuid>)
 *                                             ask the labeller again about judgment paragraphs left "not sure"
 *                                             (finished without the labeller); only labels change; skips judgments
 *                                             whose labels the editor checked. Needs the Claude key with credits
 *   pnpm library relabel (--all | --source <uuid>) --batch [--again]
 *                                             the same question as a batch (Message Batches API, half price);
 *                                             answers arrive within 24 hours; a paragraph this labeller version
 *                                             already answered "not sure" is not sent again unless --again.
 *                                             Needs the Claude key with credits
 *   pnpm library batches                      check the batches still waiting and apply the answers of those that
 *                                             ended (safe to run again)
 *   pnpm library label-eval                   score the labeller against the judgments whose labels the editor
 *                                             checked (nothing changes; about US$0.02 a run)
 *   pnpm library label-eval --rules           the same for the free wording rules (no AI; exits 2 on a dangerous
 *                                             mistake)
 *   pnpm library kanoon --tid 1214064 [--tid …]   load judgments from Indian Kanoon (provisional until checked)
 *   pnpm library gaps [--state waiting|all|open|…]   the library-gap list, most teachers first
 *   pnpm library lookup --question "…" [--as teacher.a@cnlu.ac.in]
 *                                             search as that teacher; on a gap, record it, run the trusted-source
 *                                             lookup (India Code, Indian Kanoon, official links) and search again
 *   pnpm library lookup --gap <uuid>          run the lookup again for one gap (ignores the 24-hour cooldown)
 *   pnpm library reload --source <uuid>      split an Act again from its stored original (after a splitter fix) and
 *                                             finish it; its chunks are replaced
 *   pnpm library resplit [--source <uuid>]  split stored judgments again (after a splitter fix) from the copy in
 *                                             storage (Kanoon JSON or official PDF; nothing fetched); only judgments
 *                                             whose paragraphs change are rewritten (ids and labels kept where same)
 *                                             --no-label: no Claude now (labels and the opinion check later by batch,
 *                                             half price: relabel --all --batch, opinions --batch, batches); changed
 *                                             paragraphs are embedded (Voyage)
 *   pnpm library pack --file packages/db/seeds/packs/adr.json [--only acts|cases] [--dry]
 *                                             load a course pack: its Acts from India Code (official → live) and its
 *                                             leading cases, each matched by name: the Supreme Court Reports first
 *                                             (official, kept), Indian Kanoon for gaps and where the official copy is
 *                                             a scan (provisional). --dry searches only (nothing fetched or loaded)
 *   pnpm library official [--source <uuid>] [--dry]
 *                                             replace Indian Kanoon copies of Supreme Court judgments with the
 *                                             official report: typeset copies replace the text in place (ids kept),
 *                                             scanned copies are kept beside the cleaner text with their citations
 *   pnpm library link-cases --file <pack.json> [--dry]
 *                                             link each leading case to its topics (from the pack's note on it:
 *                                             sections and topic names; or the topics the pack names); unconfirmed
 *   pnpm library terms [--grant <key> --credit "<exact words>" --ref "<email or letter, date>"]
 *                                             the licence, credit and scope of each place documents come from,
 *                                             how many works use them and which terms are still to read; --grant
 *                                             records a permission (e.g. law_commission) and its works follow
 *   pnpm library identifiers [--source <uuid>] [--acts] [--dry]
 *                                             citations, links and Act numbers in one standard form, and the
 *                                             addresses of works and units (new loads get them on finishing);
 *                                             --acts first asks India Code for the numbers of Acts loaded without
 *                                             them; --dry rolls everything back
 *   pnpm library duplicates [--source <uuid>] [--dry]
 *                                             the duplicate check over the whole library (or one source): the same
 *                                             file, paragraphs, citation, parties and date, or Act; each possible
 *                                             second copy is put to the editor on the review screen, never merged
 *   pnpm library escr --year <yyyy> [--limit n] [--finish] [--dry]
 *                                             a year of the Supreme Court Reports from the eSCR mirror (step 13),
 *                                             one item per judgment: the citation and date the PDF prints on its first
 *                                             page are checked against the catalogue; a disagreement is kept for the
 *                                             editor and that judgment waits for her ("not yet reviewed"). Free: it
 *                                             stops before labelling and embedding (sources stay "processing") unless
 *                                             --finish (embeds; needs Voyage). Then: finish --all --no-label, relabel
 *                                             --all --batch, batches. Judgments already held are skipped. --dry
 *                                             downloads and checks the PDFs, writes nothing
 *   pnpm library opinions [--source <uuid>] [--again] [--ask]
 *                                             who wrote which opinion, checked (migration 0034): the self-checks
 *                                             (every author on the Bench, a majority …) for judgments not yet
 *                                             checked, free; a judgment with more than one judge stays pending (no
 *                                             paragraph counts as the majority) until --ask has the labeller read
 *                                             it too (one Claude call each, about US$0.0006). --again: all judgments
 *   pnpm library relabel (--all | --source <uuid>) --estimate
 *                                             prices what `relabel --batch` would send (input from the requests' own
 *                                             text, output at past batches' rate); sends nothing
 *   pnpm library opinions --batch [--max-usd n] | --estimate
 *                                             the same second reading as a batch (half price), newest judgments
 *                                             first; --estimate prices it and sends nothing; answers are applied by
 *                                             `pnpm library batches`
 *   pnpm library links (--all | --source <uuid>) [--parallel n]
 *                                             the citation map (step 18, migration 0038), free: for each judgment, the
 *                                             cases its official report lists (re-read from the stored PDF) and the
 *                                             citations in its paragraphs, each matched to a held judgment only when
 *                                             a report number and the parties agree; the Articles of the Constitution
 *                                             it applies (a bare "Article 21" only when the judgment ties that Article
 *                                             to the Constitution elsewhere) and the Acts it lists. Then matches every
 *                                             citation in the library again
 *   pnpm library links --match              match every citation again (after a load: cases cited earlier may now
 *                                             be held), free
 *   pnpm library links --missing [--out missing-cases.csv]
 *   pnpm library cited --from <check file> [--limit n] [--only tid,…] [--dry]   step 19: load the cases a check confirmed (and
 *                                             candidates that print one of their report numbers); no new search
 *   pnpm library links --missing --check-kanoon [--limit 50] [--out …]   search Indian Kanoon for the first n (searches
 *                                             only, about Rs 0.50 each, at most two a case; nothing downloaded)
 *                                             step 19's list: every cited case the library does not hold, one row a
 *                                             case (report numbers printed together count as one), Constitutional
 *                                             Law first, with what loading them would cost; reads only
 *   pnpm library links --report [--limit 30]
 *                                             what the map holds: citations found and matched, why the rest are not,
 *                                             the most-cited judgments held, the most-cited cases not held (what step
 *                                             19 loads) and the Articles most applied
 *   pnpm library vector-eval [--sample 300] [--no-questions]
 *                                             how well the meaning-search catalogue (half precision, migration 0036)
 *                                             finds the true nearest paragraphs, worked out exactly from the full
 *                                             fingerprints: paragraphs of the library as questions (free) and the
 *                                             retrieval eval sets' questions (a few thousand Voyage tokens; left out
 *                                             with --no-questions). Run after every large load; exits 2 if the real
 *                                             questions' top 10 falls below 95%. Changes nothing
 *   pnpm library runs [--run <id>] [--limit 20]
 *                                             the logbook of loads (step 12): each run's adapter, status, items done,
 *                                             skipped, failed and not tried, cost, time and what it wrote; --run lists
 *                                             one run's items with their results and errors
 *   pnpm library runs --retry <id>          load the failed and unstarted items of a run again, as a new run
 *   Loads take --parallel n (1–16, default 1): n items at a time, for loads that wait on Voyage or a download.
 *   Loads and retries take --max-usd <n> and --max-voyage-tokens <n>: the run starts no new item once it has spent
 *   that much (a budget, or what is left of a free allowance); the rest stay pending for `runs --retry`.
 *   Every command that loads or changes works (finish, relabel, kanoon, reload, resplit, official, pack, escr) records
 *   a run; a run stops after five failures in a row with the same error, leaving the rest to retry.
 *   pnpm library relink [--dry]             keep the Kanoon link of each official copy that replaced a Kanoon text
 *                                             (from the Kanoon file still in storage; nothing fetched), so a lookup
 *                                             never loads the same case again
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { caseMatches, linkCase, matchHeldCase, signalText, type KanoonDoc } from '@nyaai/legal';
import { createPool, withTenant } from '@nyaai/db';
import { loadConfig } from '../src/config.ts';
import { usageSink } from '../src/services/usage/index.ts';
import {
  batchGatewayFrom,
  escrFrom,
  gatewayFrom,
  indiaCodeFrom,
  kanoonFrom,
  storageFrom,
  voyageFrom,
  webSearchFrom,
} from '../src/services/factory/index.ts';
import { heldJudgments, kanoonUrl } from '../src/services/ingest/kanoon.ts';
import { findCitedCase } from '../src/services/ingest/cited-case.ts';
import { actDetails } from '../src/services/ingest/india-code.ts';
import { findDuplicates, recordDuplicates } from '../src/services/ingest/duplicates.ts';
import { assignIdentifiers } from '../src/services/ingest/identifiers.ts';
import { collectBatches, planLabelBatch } from '../src/services/ingest/batch-label.ts';
import { scoreLabeller, scoreRules } from '../src/services/ingest/label-eval.ts';
import { vectorEval } from '../src/services/search/vector-eval.ts';
import {
  linksReport,
  matchLinks,
  missingWorks,
  type LinksReport,
  type MatchResult,
  type MissingWork,
} from '../src/services/ingest/links.ts';
import { collectOpinionBatches, planOpinionBatch, submitOpinionBatch } from '../src/services/ingest/batch-opinions.ts';
import { anthropicPrice, INR_PER_USD, kanoonCallMicroUsd } from '../src/services/pricing/index.ts';
import { PROMPTS } from '@nyaai/prompts';
import { TokenAllowance } from '../src/services/voyage/index.ts';
import type { IndiaCodeAct } from '../src/services/india-code/index.ts';
import { createGapLookup, searchWithLookup, type TenantRunner } from '../src/services/lookup/index.ts';
import {
  listRuns,
  retryRun,
  runLoad,
  type LoadItem,
  type RunQuality,
  type RunSummary,
} from '../src/services/ingest/runs.ts';
import { loadAdapters, NEEDS_EDITOR, Pack, runVersions } from './load-adapters.ts';

const [command, ...rest] = process.argv.slice(2);
const { values } = parseArgs({
  args: rest,
  options: {
    all: { type: 'boolean' },
    source: { type: 'string', multiple: true },
    tid: { type: 'string', multiple: true },
    state: { type: 'string', default: 'waiting' },
    question: { type: 'string' },
    as: { type: 'string', default: 'teacher.a@cnlu.ac.in' },
    gap: { type: 'string' },
    file: { type: 'string' },
    only: { type: 'string' },
    dry: { type: 'boolean' },
    acts: { type: 'boolean' },
    batch: { type: 'boolean' },
    exclude: { type: 'string', multiple: true },
    v1: { type: 'boolean' },
    rules: { type: 'boolean' },
    again: { type: 'boolean' },
    ask: { type: 'boolean' },
    estimate: { type: 'boolean' },
    parallel: { type: 'string' },
    grant: { type: 'string' },
    ref: { type: 'string' },
    credit: { type: 'string' },
    run: { type: 'string' },
    retry: { type: 'string' },
    limit: { type: 'string' },
    year: { type: 'string' },
    finish: { type: 'boolean' },
    'no-label': { type: 'boolean' },
    'no-questions': { type: 'boolean' },
    'max-usd': { type: 'string' },
    'max-voyage-tokens': { type: 'string' },
    sample: { type: 'string' },
    match: { type: 'boolean' },
    missing: { type: 'boolean' },
    'check-kanoon': { type: 'boolean' },
    live: { type: 'boolean' },
    from: { type: 'string' },
    out: { type: 'string' },
    report: { type: 'boolean' },
  },
});

const config = loadConfig();
if (!config.DATABASE_URL_LIBRARY) throw new Error('DATABASE_URL_LIBRARY is not set');
// --parallel n: loads run n items at a time (Voyage and downloads wait on the network), each needing a connection.
const parallel = Math.max(1, Math.min(16, Number(values.parallel ?? 1) || 1));
// --max-usd / --max-voyage-tokens: the run stops before starting an item once it has spent this much (a budget, or
// what is left of a free allowance); the rest stay pending for `runs --retry`.
const positive = (v: string | undefined, flag: string) => {
  if (v === undefined) return undefined;
  const n = Number(v.replace(/[_,]/g, ''));
  if (!Number.isFinite(n) || n <= 0) throw new Error(`${flag} needs a positive number`);
  return n;
};
const maxUsd = positive(values['max-usd'], '--max-usd');
const maxVoyage = positive(values['max-voyage-tokens'], '--max-voyage-tokens');
// The Voyage cap is kept on every request, not only between items: several items run at once, and one judgment can
// need tens of thousands of tokens, so a check between items alone could pass the cap (and charge a paid account).
const voyageAllowance = maxVoyage !== undefined ? new TokenAllowance(maxVoyage) : undefined;
const limits =
  maxUsd !== undefined || maxVoyage !== undefined
    ? {
        ...(maxUsd !== undefined ? { usd: maxUsd } : {}),
        ...(maxVoyage !== undefined ? { tokens: { voyage: maxVoyage } } : {}),
      }
    : undefined;
const library = createPool(config.DATABASE_URL_LIBRARY, parallel + 2);
const usage = usageSink(library, { collegeId: 'global', ownerId: null });
const deps = {
  library,
  voyage: voyageFrom(config, usage, { allowance: voyageAllowance }),
  gateway: gatewayFrom(config),
  usage,
  embedModel: config.VOYAGE_EMBED_MODEL,
  progress: (s: string) => void process.stdout.write(`  ${s}…\n`),
};

// Library loads ask Claude live only with --live; otherwise their labels and opinion checks wait for a batch.
const live = !!values.live;
const adapters = loadAdapters(config, { library, progress: deps.progress, voyageAllowance }, { dry: values.dry, live });
const usd = (micro: number) => `US$${(micro / 1e6).toFixed(4)}`;
const ago = (d: Date) => d.toISOString().slice(0, 16).replace('T', ' ');

/** Loads the items as one run in the logbook (step 12) and prints what it did. */
async function runCli(adapter: string, items: LoadItem[], args: Record<string, unknown>): Promise<RunSummary | null> {
  if (!items.length) {
    console.log('Nothing to load.');
    return null;
  }
  const a = adapters[adapter]!;
  console.log(`${adapter}: ${items.length} item(s)`);
  const s = await runLoad(
    library,
    { adapter, version: a.version, args: { ...args, versions: runVersions(config) } },
    items,
    a.handler,
    { usage, log: (l) => console.log(l), parallel, limits },
  );
  printSummary(s);
  if (!live && s.counts.done > 0) await printBatchWaiting(s.runId);
  return s;
}

/** What this load (without --live) left for a batch in the judgments it wrote, and the commands that send it. */
async function printBatchWaiting(runId: string): Promise<void> {
  const r = (
    await library.query<{ paragraphs: number; judgments: number; opinions: number }>(
      `with mine as (select distinct unnest(source_ids) as id from ingest_run_items where run_id = $1)
       select (select count(*)::int from chunks c join mine m on m.id = c.source_id
                where c.kind <> 'headnote' and c.para_role = 'unknown') as paragraphs,
              (select count(distinct c.source_id)::int from chunks c join mine m on m.id = c.source_id
                where c.kind <> 'headnote' and c.para_role = 'unknown') as judgments,
              (select count(*)::int from sources s join mine m on m.id = s.id
                where s.type = 'judgment' and s.opinions_check = 'pending') as opinions`,
      [runId],
    )
  ).rows[0]!;
  if (!r.paragraphs && !r.opinions) return;
  console.log(
    `This load left for a batch (half price; no Claude was asked live): ${r.paragraphs} "not sure" paragraph(s) in ${r.judgments} judgment(s), ${r.opinions} opinion check(s). Price: pnpm library relabel --all --estimate, opinions --estimate; send: relabel --all --batch, opinions --batch.`,
  );
}

function qualityLine(q: Partial<RunQuality>): string | null {
  if (!q.works) return null;
  const parts = [
    `${q.works} work(s) (${Object.entries(q.byStatus ?? {})
      .map(([k, n]) => `${n} ${k}`)
      .join(', ')})`,
    `${q.units} units`,
    q.paragraphs ? `${q.paragraphsNotSure} of ${q.paragraphs} paragraphs not sure` : null,
    q.unitsNotEmbedded ? `${q.unitsNotEmbedded} units NOT EMBEDDED` : null,
    q.unitsNeedingReview ? `${q.unitsNeedingReview} units need review` : null,
    q.scanned ? `${q.scanned} scanned` : null,
    q.actsMissingSections ? `${q.actsMissingSections} Act(s) MISSING sections` : null,
    q.possibleDuplicates ? `${q.possibleDuplicates} possible duplicate(s) for the editor` : null,
  ];
  return parts.filter(Boolean).join(', ');
}

function printSummary(s: RunSummary): void {
  const c = s.counts;
  console.log(
    `run ${s.runId}: ${s.status.toUpperCase()}; ${c.done} done, ${c.skipped} skipped, ${c.failed} failed, ${c.pending} not tried; ${usd(s.costMicroUsd)}, ${Math.round(s.seconds)}s`,
  );
  if (s.note) console.log(`  ${s.note}`);
  const q = qualityLine(s.quality);
  if (q) console.log(`  wrote ${q}`);
  if (c.failed + c.pending) console.log(`  to load the rest again: pnpm library runs --retry ${s.runId}`);
}

/** A dry run searches only: the handlers run outside the logbook (nothing is written). */
async function dryCli(adapter: string, items: LoadItem[]): Promise<void> {
  const tally = new Map<string, number>();
  for (const it of items) {
    let outcome = 'failed';
    try {
      const r = await adapters[adapter]!.handler(it.input as never, { runId: 'dry', key: it.key, usage });
      outcome = r.outcome;
      console.log(`  ${it.key}: ${r.detail ?? r.outcome}`);
    } catch (err) {
      console.log(`  ${it.key}: FAILED ${err instanceof Error ? err.message : String(err)}`);
    }
    tally.set(outcome, (tally.get(outcome) ?? 0) + 1);
  }
  console.log(`dry run, nothing written: ${[...tally].map(([k, n]) => `${n} ${k}`).join(', ')}`);
}

/** Source ids as run items. */
function printMatch(m: MatchResult) {
  console.log(
    `Matched ${m.matched} of ${m.checked} citations to held judgments; not matched: ${
      Object.entries(m.unresolved)
        .sort((a, b) => b[1] - a[1])
        .map(([k, n]) => `${n} ${k}`)
        .join(', ') || 'none'
    }${m.conflicts ? `; ${m.conflicts} citation(s) whose report numbers point at two held judgments` : ''}`,
  );
}

function printLinksReport(r: LinksReport) {
  const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '—');
  console.log(
    `\nCitation map: ${r.withLinks} of ${r.judgments} judgments have links; ${r.withList} with the report's own lists`,
  );
  for (const c of r.cites)
    console.log(
      `  cites (${c.foundBy}): ${c.total}, matched to a held judgment ${c.matched} (${pct(c.matched, c.total)})`,
    );
  console.log(
    `  not matched: ${Object.entries(r.unresolved)
      .sort((a, b) => b[1] - a[1])
      .map(([k, n]) => `${n} ${k}`)
      .join(', ')}`,
  );
  console.log(`\nMost cited, held:`);
  for (const h of r.topHeld) console.log(`  ${String(h.citedBy).padStart(4)}  ${h.title}`);
  console.log(`\nMost cited, NOT held (${r.missingWorks} cited works in all; step 19 loads from here):`);
  for (const w of r.topMissing)
    console.log(
      `  ${String(w.citedBy).padStart(4)}  ${w.year ?? '----'}  ${w.name ?? '(no name printed)'}  [${w.ids.slice(0, 3).join(' ')}]`,
    );
  console.log(`\nArticles most applied (judgments; of them, by the reporter's headnote or keywords):`);
  console.log(`  ${r.articles.map((a) => `Art. ${a.article}: ${a.judgments} (${a.byReporter})`).join(', ')}`);
}

const sourceItems = (ids: string[]): LoadItem[] => ids.map((id) => ({ key: `source:${id}`, input: { sourceId: id } }));

try {
  if (command === 'finish') {
    const ids = values.all
      ? // Newest decisions first: when a budget stops the run, what is finished is the most recent law.
        (
          await library.query<{ id: string }>(
            "select id from sources where status = 'processing' order by decided_on desc nulls last, created_at",
          )
        ).rows.map((r) => r.id)
      : (values.source ?? []);
    const noLabel = !!values['no-label'];
    await runCli(
      'finish',
      ids.map((id) => ({ key: `source:${id}`, input: { sourceId: id, noLabel } })),
      { all: !!values.all, noLabel },
    );
  } else if (command === 'relabel' && values.estimate) {
    // What `relabel --batch` would send, priced; nothing is sent. Input from the requests' own text (about 3.6
    // characters a token); output at the past rate (labeller tokens out per batch-labelled paragraph; online calls
    // are counted too, so it errs high).
    const plan = await planLabelBatch(library, {
      sourceIds: values.all ? undefined : (values.source ?? []),
      again: !!values.again,
    });
    const price = anthropicPrice(config.MODEL_CHECKER);
    const past = (
      await library.query<{ out: string | null; paras: string | null }>(
        `select (select sum(output_tokens) from usage where prompt_id = 'labeller.roles') as out,
                (select sum(cardinality(i.refs)) from ai_batch_items i join ai_batches b on b.id = i.batch_id
                  where b.prompt_id = 'labeller.roles' and i.status = 'applied') as paras`,
      )
    ).rows[0]!;
    // The library role may not read the usage records: then the rate measured on 2026-12-31 (11.6M tokens out for
    // 192,418 batch-labelled paragraphs, online calls included, so it errs high).
    const measured = !!(past.out && past.paras);
    const outPerPara = measured ? Number(past.out) / Number(past.paras) : 60;
    const inTokens = plan.items.reduce(
      (n, it) => n + (PROMPTS['labeller.roles'].system.length + it.request.task.length) / 3.6,
      0,
    );
    const usd = (inTokens * price.in + plan.paragraphs * outPerPara * price.out) / 1e6 / 2;
    console.log(
      `Would send ${plan.paragraphs} "not sure" paragraph(s) of ${plan.sources} judgment(s) in ${plan.items.length} request(s): about ${Math.round(inTokens).toLocaleString()} tokens in, ${Math.round(plan.paragraphs * outPerPara).toLocaleString()} out (${outPerPara.toFixed(0)} a paragraph, ${measured ? 'from the usage records' : 'the rate measured on 2026-12-31'}); about US$${usd.toFixed(2)} as a batch. Nothing sent (--estimate).`,
    );
  } else if (command === 'relabel' && values.batch) {
    // Step 10: the same question as a batch, at half price; the answers arrive within 24 hours (`pnpm library batches`).
    const sourceIds = values.all ? null : (values.source ?? []);
    const again = !!values.again;
    await runCli('relabel_batch', [{ key: 'batch', input: { sourceIds, again } }], { all: !!values.all, again });
  } else if (command === 'vector-eval') {
    // The eval sets' questions (retrieval items and red-team checks), the same ones `pnpm eval:retrieval` asks.
    const questions: string[] = [];
    const root = path.resolve(import.meta.dirname, '../../..');
    if (!values['no-questions'])
      for (const f of fs.readdirSync(path.resolve(root, 'eval/sets')).filter((x) => /^retrieval.*\.json$/.test(x))) {
        const set = JSON.parse(fs.readFileSync(path.resolve(root, 'eval/sets', f), 'utf8')) as {
          items?: { question: string }[];
          redteam?: { question: string }[];
        };
        questions.push(...[...(set.items ?? []), ...(set.redteam ?? [])].map((i) => i.question));
      }
    const r = await vectorEval(library, {
      paragraphs: Math.max(1, Number(values.sample ?? 300) || 300),
      questions,
      voyage: questions.length ? deps.voyage : null,
    });
    const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
    console.log(
      `${r.paragraphs} paragraphs; catalogue (half precision) ${(r.catalogueBytes / 1024 / 1024).toFixed(0)} MB`,
    );
    for (const row of r.rows)
      console.log(
        `  ${String(row.questions).padStart(4)} ${row.kind}s: true top 50 found ${pct(row.recall50)}, top 10 ${pct(row.recall10)}; ${row.catalogueMs.toFixed(1)} ms a search (checking every paragraph: ${row.exactMs.toFixed(0)} ms)`,
      );
    const real = r.rows.find((x) => x.kind === 'question');
    if (real && real.recall10 < 0.95) {
      console.log(
        'The catalogue misses more than 1 in 20 of the true top 10 for real questions: see docs/memory.md (0036).',
      );
      process.exitCode = 2;
    }
  } else if (command === 'label-eval' && values.rules) {
    // The free wording rules against the same answer key (no AI; nothing changes).
    const r = await scoreRules(library, { exclude: values.exclude });
    console.log(
      `rules: ${r.judgments} checked judgment(s), ${r.paragraphs} paragraph(s) with a role from the editor; the rules placed ${r.fired}`,
    );
    console.log(`  same as the editor: ${r.agree} of ${r.fired}`);
    console.log(`  DANGEROUS (facts, arguments or a lower court called the court's own): ${r.dangerous}`);
    for (const [gold, row] of Object.entries(r.confusion))
      console.log(
        `  editor ${gold}: ${Object.entries(row)
          .map(([k, n]) => `${n} ${k}`)
          .join(', ')}`,
      );
    for (const x of r.dangerousExamples)
      console.log(`  - ${x.title} para ${x.paraNo ?? '?'} (editor ${x.gold}, rules ${x.got}): ${x.text}`);
    if (r.dangerous) process.exitCode = 2;
  } else if (command === 'label-eval') {
    // Step 11: the labeller against the judgments whose labels the editor checked (nothing in the library changes).
    if (!deps.gateway) throw new Error('label-eval needs ANTHROPIC_API_KEY (with credits): it asks the labeller');
    const r = await scoreLabeller(library, deps.gateway, usage, { exclude: values.exclude, v1: values.v1 });
    const pct = (n: number) => `${Math.round((100 * n) / Math.max(1, r.labelled))}%`;
    console.log(
      `labeller.roles v${r.promptVersion}: ${r.judgments} checked judgment(s), ${r.paragraphs} paragraph(s), ${r.labelled} with a role from the editor`,
    );
    console.log(`  same role as the editor: ${r.agree} (${pct(r.agree)})`);
    console.log(`  "not sure" where she gave a role: ${r.unsure} (${pct(r.unsure)})`);
    console.log(
      `  DANGEROUS (facts, arguments or a lower court called the court's own): ${r.dangerous} (${pct(r.dangerous)})`,
    );
    const roles = ['facts', 'arguments', 'lower_court_summary', 'discussion', 'holding', 'unknown'];
    console.log(`  editor / labeller    ${roles.map((x) => x.slice(0, 9).padStart(10)).join('')}`);
    for (const g of roles)
      console.log(`  ${g.padEnd(20)}${roles.map((x) => String(r.confusion[g]?.[x] ?? 0).padStart(10)).join('')}`);
    console.log(`  cost US$${(r.costMicroUsd / 1e6).toFixed(4)}`);
    if (values.dry === undefined && process.env.LABEL_EVAL_EXAMPLES)
      for (const x of r.dangerousExamples)
        console.log(
          `\n  [editor: ${x.gold} / labeller: ${x.got}] ${x.title} ¶${x.paraNo ?? '?'}\n  ${x.text.replace(/\s+/g, ' ').slice(0, 400)}`,
        );
  } else if (command === 'batches') {
    // Step 10: checks every batch still waiting and applies the answers of those that ended. Safe to run again.
    const batches = batchGatewayFrom(config);
    if (!batches) throw new Error('batches needs ANTHROPIC_API_KEY');
    const results = await collectBatches(library, batches, usage);
    const opinionResults = await collectOpinionBatches(library, batches, usage);
    if (!results.length && !opinionResults.length) console.log('No batch is waiting.');
    for (const r of opinionResults)
      console.log(
        r.state === 'waiting'
          ? `  ${r.externalId} (opinions): still running (${r.processing} request(s) left)`
          : `  ${r.externalId} (opinions): applied; ${r.confirmed} confirmed, ${r.flagged} flagged for the editor, ${r.stale} not applied (changed meanwhile), ${r.failed} request(s) failed; US$${((r.costMicroUsd ?? 0) / 1e6).toFixed(4)}`,
      );
    for (const r of results)
      console.log(
        r.state === 'waiting'
          ? `  ${r.externalId}: still running (${r.processing} request(s) left)`
          : `  ${r.externalId}: applied; ${r.placed} paragraph(s) placed, ${r.stillUnsure} still not sure, ${r.failed} request(s) failed; US$${((r.costMicroUsd ?? 0) / 1e6).toFixed(4)}`,
      );
  } else if (command === 'relabel') {
    const ids = values.all
      ? (
          await library.query<{ id: string }>(
            `select s.id from sources s
              where s.type = 'judgment' and s.status <> 'retired' and not s.roles_sampled
                and exists (select 1 from chunks c where c.source_id = s.id and c.kind <> 'headnote' and c.para_role = 'unknown')
              order by s.created_at`,
          )
        ).rows.map((r) => r.id)
      : (values.source ?? []);
    await runCli('relabel', sourceItems(ids), { all: !!values.all });
  } else if (command === 'kanoon') {
    const tids = (values.tid ?? []).map(Number).filter((n) => Number.isInteger(n) && n > 0);
    await runCli(
      'kanoon',
      tids.map((tid) => ({ key: `kanoon:${tid}`, input: { tid } })),
      {},
    );
  } else if (command === 'gaps') {
    const states =
      values.state === 'waiting' ? ['open', 'looking', 'loaded'] : values.state === 'all' ? null : [values.state!];
    const rows = await library.query<{
      id: string;
      state: string;
      kind: string;
      teachers: number;
      asks: number;
      question: string;
      act_name: string | null;
      leads: unknown[];
      attempts: { provider: string; outcome: string; detail: string }[];
    }>(
      `select id, state, kind, teachers, asks, question, act_name, leads, attempts from library_gaps
        where ($1::gap_state[] is null or state = any($1)) order by teachers desc, asks desc, last_seen_at desc limit 50`,
      [states],
    );
    if (!rows.rows.length) console.log('No gaps.');
    for (const g of rows.rows) {
      console.log(
        `${g.id}  [${g.state}] ${g.kind}${g.act_name ? ` (${g.act_name})` : ''}  teachers ${g.teachers}, asked ${g.asks}×\n  "${g.question}"`,
      );
      for (const a of g.attempts.slice(-4)) console.log(`    ${a.provider}: ${a.outcome} — ${a.detail}`);
      if (g.leads.length) console.log(`    ${g.leads.length} official link(s) for the editor`);
    }
  } else if (command === 'lookup') {
    const lookup = createGapLookup({
      ...deps,
      gateway: live ? deps.gateway : null,
      storage: storageFrom(config),
      kanoon: config.INDIAN_KANOON_TOKEN ? kanoonFrom(config, usage) : null,
      indiaCode: indiaCodeFrom(config),
      web: webSearchFrom(config, usage),
    });
    if (values.gap) {
      console.log(JSON.stringify(await lookup.run(values.gap, { force: true }), null, 2));
    } else if (values.question) {
      // Search exactly as the teacher would (her tenant, RLS on), on the app role.
      const app = createPool(config.DATABASE_URL, 2);
      try {
        // The library role cannot read users; the API's sign-in lookup can.
        const user = (
          await app.query<{ id: string; college_id: string; role: 'teacher' | 'admin' | 'library_editor' }>(
            'select id, college_id, role from auth_find_user($1)',
            [values.as],
          )
        ).rows[0];
        if (!user) throw new Error(`No user ${values.as}; run pnpm db:seed`);
        const tenant: TenantRunner = (fn) =>
          withTenant(app, { userId: user.id, collegeId: user.college_id, role: user.role }, fn);
        const t = Date.now();
        const r = await searchWithLookup(
          tenant,
          { query: values.question, purpose: 'explore' },
          (c) => {
            const teacherUsage = usageSink(c, { collegeId: user.college_id, ownerId: user.id });
            return {
              voyage: voyageFrom(config, teacherUsage),
              gateway: deps.gateway,
              usage: teacherUsage,
              minScore: config.RERANK_MIN_SCORE,
            };
          },
          lookup,
        );
        console.log(`outcome: ${r.outcome} (${(Date.now() - t) / 1000}s)`);
        for (const s of r.sources)
          console.log(
            `  ${s.tag} ${s.rerankScore?.toFixed(2) ?? '—'} ${s.provisional ? '[not yet reviewed] ' : ''}${s.header}`,
          );
        if (r.gap) console.log(JSON.stringify(r.gap, null, 2));
      } finally {
        await app.end();
      }
    } else {
      throw new Error('lookup needs --question "<text>" or --gap <id>');
    }
  } else if (command === 'reload') {
    await runCli('reload', sourceItems(values.source ?? []), {});
  } else if (command === 'resplit') {
    // Kanoon judgments (from the stored JSON) and official or uploaded PDFs, read again from storage; only those
    // whose paragraphs change are rewritten.
    const ids = (
      await library.query<{ id: string }>(
        `select id from sources
          where type = 'judgment' and status <> 'retired' and storage_key is not null
            and (origin = 'indian_kanoon' or (origin in ('court_site', 'upload') and storage_key like '%.pdf'))
            and ($1::uuid[] is null or id = any($1)) order by title`,
        [values.source?.length ? values.source : null],
      )
    ).rows.map((r) => r.id);
    const noLabel = !!values['no-label'];
    await runCli(
      'resplit',
      ids.map((sourceId) => ({ key: `source:${sourceId}`, input: { sourceId, noLabel } })),
      { noLabel },
    );
  } else if (command === 'opinions' && (values.batch || values.estimate)) {
    // The second reading as a batch, half price: judgments still waiting, newest first. --estimate prices it and sends
    // nothing; --max-usd sends only the newest that fit. Judgments that need no reading are decided either way (free).
    const plan = await planOpinionBatch(library, { sourceIds: values.source?.length ? values.source : undefined });
    const price = anthropicPrice(config.MODEL_CHECKER);
    // Prices are US$ per million tokens and a batch costs half; about 3.6 characters a token in, and about 120 tokens
    // out a judgment (812 online readings of 2024: 5,809 in and 102 out on average).
    // Both batches sent so far cost about a third more than this reckoning (US$1.77 against 1.33 on 2026-12-30,
    // US$0.85 against 0.65 on 2026-12-31): the estimate and the --max-usd limit count that in, so a limit holds.
    const OVERRUN = 1.33;
    const costOf = (task: string) =>
      ((((PROMPTS['opinions.read'].system.length + task.length) / 3.6) * price.in + 120 * price.out) / 1e6 / 2) *
      OVERRUN;
    const all = plan.questions.reduce((sum, q) => sum + costOf(q.task), 0);
    const decided = Object.entries(plan.decided)
      .map(([k, n]) => `${n} ${k}`)
      .join(', ');
    console.log(`Decided without asking: ${decided || 'none'}`);
    console.log(
      `Waiting for a second reading: ${plan.questions.length} judgment(s); about US$${all.toFixed(2)} as a batch (past batches' over-run included)`,
    );
    if (values.estimate || !plan.questions.length) {
      if (values.estimate) console.log('Nothing sent (--estimate).');
    } else {
      const batches = batchGatewayFrom(config);
      if (!batches) throw new Error('opinions --batch needs ANTHROPIC_API_KEY (with credits)');
      let spend = 0;
      const send = plan.questions.filter((q) => {
        spend += costOf(q.task);
        return maxUsd === undefined || spend <= maxUsd;
      });
      if (!send.length) console.log(`Nothing fits under US$${maxUsd}.`);
      else {
        const r = await submitOpinionBatch(library, batches, send);
        console.log(
          `Sent ${r.sent} judgment(s) (newest first${send.length < plan.questions.length ? `; ${plan.questions.length - send.length} left for later, over the limit` : ''}) in ${r.batchIds.length} batch(es); run \`pnpm library batches\` to apply the answers`,
        );
      }
    }
  } else if (command === 'opinions') {
    const ids = (
      await library.query<{ id: string }>(
        `select id from sources
          where type = 'judgment' and status <> 'retired'
            and ($2 or opinions_check is null or opinions_check = 'pending')
            and ($1::uuid[] is null or id = any($1)) order by decided_on nulls last, title`,
        [values.source?.length ? values.source : null, !!values.again],
      )
    ).rows.map((r) => r.id);
    await runCli(
      'opinions',
      ids.map((sourceId) => ({ key: `source:${sourceId}`, input: { sourceId, ask: !!values.ask } })),
      { ask: !!values.ask, again: !!values.again },
    );
  } else if (command === 'links' && values.missing && values['check-kanoon']) {
    // Before loading step 19's cases: is each of the first n on Indian Kanoon, and is it surely the case? Two keys
    // (`findCitedCase`): the official report by report number, then Kanoon's document by the official decision date;
    // without an official report, name and year make only a candidate, loaded later only if its own report numbers
    // agree. Searches only (at most three a case); nothing is downloaded or stored. Each row is written as soon as it
    // is found, and a case already in the file (by its report numbers) is not searched again: a run that stops
    // (Kanoon dropped the connection after about 140 searches, 2027-01-01) resumes without paying twice.
    const n = Math.min(Number(values.limit ?? 50) || 50, 200);
    const works = (await missingWorks(library)).slice(0, n);
    const out = path.resolve(process.env.INIT_CWD ?? process.cwd(), values.out ?? 'missing-cases-kanoon-check.csv');
    const HEADER =
      'rank,our_name,our_year,outcome,kanoon_title,kanoon_date,kanoon_link,official_report_title,official_report_citation,note,searches,report_numbers';
    const cell = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const cellsOf = (line: string) => [...line.matchAll(/"((?:[^"]|"")*)"/g)].map((m) => m[1]!.replace(/""/g, '"'));
    const done = new Map<string, string[]>();
    if (fs.existsSync(out)) {
      const [head, ...lines] = fs.readFileSync(out, 'utf8').split('\n').filter(Boolean);
      if (head !== HEADER) throw new Error(`${out} is not a check file of this form; give another --out.`);
      for (const line of lines) {
        const r = cellsOf(line);
        if (r.length === 12) done.set(r[11]!, r);
      }
    } else fs.writeFileSync(out, HEADER + '\n');
    const seen = new Map<number, number>();
    for (const r of done.values()) {
      const tid = Number(/\/doc\/(\d+)\//.exec(r[6]!)?.[1]);
      if (tid && !seen.has(tid)) seen.set(tid, Number(r[0]));
    }
    const kanoon = kanoonFrom(config, usage);
    const escr = escrFrom(storageFrom(config), config);
    let searches = 0;
    const count: Record<string, number> = {};
    for (const [i, w] of works.entries()) {
      const rank = i + 1;
      const key = w.ids.join(' ');
      const before = done.get(key);
      if (before) {
        count[before[3]!] = (count[before[3]!] ?? 0) + 1;
        continue;
      }
      const name = w.name?.replace(/\s+vs\.?\s+/i, ' v. ').trim() ?? null;
      let row: string[];
      if (!name || !/\s(?:v\.?|vs\.?|versus)\s|^in\s+re\b/i.test(name)) {
        row = [String(rank), name ?? '', String(w.year ?? ''), 'no_name', '', '', '', '', '', '', '0', key];
      } else {
        const f = await findCitedCase(
          { name, year: w.year, ids: w.ids, idCites: w.idCites, supremeCourt: w.court === 'supreme_court' },
          { kanoon, escr },
        );
        searches += f.searches;
        const earlier = f.hit ? seen.get(f.hit.tid) : undefined;
        if (f.hit && earlier === undefined) seen.set(f.hit.tid, rank);
        const outcome = earlier !== undefined ? 'same_case_as_earlier_row' : f.outcome;
        const note =
          earlier !== undefined
            ? `same case as #${earlier}`
            : f.outcome === 'candidate'
              ? 'no official report to check against: loaded only if its own report numbers match'
              : f.outcome === 'not_found'
                ? `not found; Kanoon's first hits: ${f.seen.join(' | ')}`
                : '';
        row = [
          String(rank),
          name,
          String(w.year ?? ''),
          outcome,
          f.hit?.title ?? '',
          f.hit?.publishdate ?? '',
          f.hit ? kanoonUrl(f.hit.tid) : '',
          f.official?.title ?? '',
          f.official ? [f.official.citation, f.official.neutralCitation].filter(Boolean).join('; ') : '',
          note,
          String(f.searches),
          key,
        ];
        console.log(
          `${String(rank).padStart(3)}. ${name.slice(0, 55).padEnd(55)} ${outcome.padEnd(12)} ${f.hit ? f.hit.title.slice(0, 60) : ''}${note && f.hit ? `  [${note}]` : ''}`,
        );
      }
      fs.appendFileSync(out, row.map(cell).join(',') + '\n');
      count[row[3]!] = (count[row[3]!] ?? 0) + 1;
    }
    const usd = (searches * kanoonCallMicroUsd('search')) / 1_000_000;
    console.log(
      `\n${works.length} cases (${done.size} from an earlier run, not searched again): ${Object.entries(count)
        .map(([k, v]) => `${k} ${v}`)
        .join(', ')}. This run: ${searches} searches, about Rs ${(usd * INR_PER_USD).toFixed(2)} (US$${usd.toFixed(
        2,
      )}). Written to ${out}`,
    );
  } else if (command === 'links' && values.missing) {
    // Step 19's list: every cited case the library does not hold, one row a case, Constitutional Law first; and what
    // loading them would cost, from measured rates. Reads only.
    const works = await missingWorks(library);
    const out = path.resolve(process.env.INIT_CWD ?? process.cwd(), values.out ?? 'missing-cases.csv');
    const cell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    fs.writeFileSync(
      out,
      [
        'rank,name,year,court,cited_by_constitutional_judgments,cited_by_judgments,probably_held_already,reporters_words,report_numbers',
        ...works.map((w, i) =>
          [
            i + 1,
            cell(w.name ?? '(no name printed)'),
            w.year ?? '',
            w.court,
            w.citedByConstitutional,
            w.citedBy,
            w.probablyHeld ? 'yes' : '',
            cell(
              Object.entries(w.treatments)
                .map(([t, n]) => `${t}: ${n}`)
                .join('; '),
            ),
            cell(w.ids.join(' ')),
          ].join(','),
        ),
      ].join('\n') + '\n',
    );
    const count = (f: (w: MissingWork) => boolean) => works.filter(f).length;
    console.log(`${works.length} cited cases not in the library; written to ${out}`);
    console.log(
      `  Supreme Court ${count((w) => w.court === 'supreme_court')} (of them ${count((w) => w.probablyHeld)} of 2018 or later: most likely held already under another number, to match, not load); High Courts ${count((w) => w.court === 'high_court')}; not known (foreign, unreported) ${count((w) => w.court === 'unknown')}`,
    );
    console.log(
      `  cited by at least one judgment applying an Article of the Constitution: ${count((w) => w.citedByConstitutional > 0)}; marked "overruled" by a reporter somewhere: ${count((w) => Object.keys(w.treatments).some((t) => t.includes('overrul')))}`,
    );
    // Kanoon: its price list (services/pricing): one search and one document, and a second search for one case in two
    // (measured 2026-12-31); at list price, before the non-commercial free credit.
    // Claude by batch per judgment: labels US$6.61 for the step-17 batches over the judgments they covered, opinion
    // check US$0.854 for 2,794 judgments; Voyage tokens from the judgments' own size (about 2.5 characters a token, 7%
    // over in step 17). Cited classics are longer than the average judgment: sizes of held judgments cited at least
    // 10 times stand in for them.
    const size = (
      await library.query<{ all_chars: string; famous_chars: string | null; judgments: string }>(
        `with sz as (select c.source_id, sum(length(c.text)) as chars from chunks c join sources s on s.id = c.source_id
                      where s.type = 'judgment' and s.status <> 'retired' group by c.source_id),
              famous as (select to_source as id from source_links where kind = 'cites' and to_source is not null
                          group by to_source having count(distinct from_source) >= 10)
         select avg(chars) as all_chars, (select avg(chars) from sz join famous f on f.id = sz.source_id) as famous_chars,
                count(*) as judgments from sz`,
      )
    ).rows[0]!;
    const avgChars = Number(size.all_chars);
    const chars = Number(size.famous_chars ?? size.all_chars);
    const ratio = chars / avgChars;
    const perCase = {
      kanoon: (kanoonCallMicroUsd('search') * 1.5 + kanoonCallMicroUsd('document')) / 1_000_000,
      voyage: (chars / 2.5) * 1.07,
      labels: (6.61 / Number(size.judgments)) * ratio,
      opinions: (0.854 / 2794) * ratio,
    };
    const loadable = works.filter((w) => w.court === 'supreme_court' && !w.probablyHeld);
    console.log(
      `\nEstimate per case (Supreme Court, not held): about ${Math.round(chars).toLocaleString()} characters (held judgments cited 10+ times; the average judgment is ${Math.round(avgChars).toLocaleString()}); Kanoon US$${perCase.kanoon.toFixed(3)}, Voyage ${Math.round(perCase.voyage).toLocaleString()} tokens, Claude by batch US$${(perCase.labels + perCase.opinions).toFixed(4)}`,
    );
    console.log('  round                          cases   Kanoon US$   Claude US$   Voyage tokens');
    for (const [label, n] of [
      ['top 50', 50],
      ['top 200', 200],
      ['top 1,000', 1000],
      ['all cited by constitutional judgments', loadable.filter((w) => w.citedByConstitutional > 0).length],
      ['all Supreme Court cases not held', loadable.length],
    ] as [string, number][]) {
      const k = Math.min(n, loadable.length);
      console.log(
        `  ${label.padEnd(30)} ${String(k).padStart(6)} ${(k * perCase.kanoon).toFixed(2).padStart(12)} ${(k * (perCase.labels + perCase.opinions)).toFixed(2).padStart(12)} ${Math.round(
          k * perCase.voyage,
        )
          .toLocaleString()
          .padStart(15)}`,
      );
    }
  } else if (command === 'links' && (values.report || values.match)) {
    if (values.match) {
      const t = Date.now();
      printMatch(await matchLinks(library));
      console.log(`  (${((Date.now() - t) / 1000).toFixed(1)}s)`);
    }
    if (values.report) printLinksReport(await linksReport(library, { top: Number(values.limit ?? 30) || 30 }));
  } else if (command === 'links') {
    const ids = values.all
      ? (
          await library.query<{ id: string }>(
            "select id from sources where type = 'judgment' and status <> 'retired' order by decided_on desc nulls last, title",
          )
        ).rows.map((r) => r.id)
      : (values.source ?? []);
    const s = await runCli('links', sourceItems(ids), { all: !!values.all });
    // Matched once at the end, over the whole library: report numbers printed together anywhere count as one case.
    if (s) printMatch(await matchLinks(library));
    if (s && values.all) printLinksReport(await linksReport(library));
  } else if (command === 'official') {
    const ids = (
      await library.query<{ id: string }>(
        `select id from sources
          where type = 'judgment' and origin = 'indian_kanoon' and status <> 'retired' and court_level = 'supreme_court'
            and ($1::uuid[] is null or id = any($1)) order by decided_on nulls last, title`,
        [values.source?.length ? values.source : null],
      )
    ).rows.map((r) => r.id);
    if (values.dry) await dryCli('official', sourceItems(ids));
    else await runCli('official', sourceItems(ids), {});
  } else if (command === 'link-cases') {
    // Leading cases to topics (EXP-1, the lecture's must-cover cases): from the pack's note on each case, by code
    // (packages/legal case-links). Links are added unconfirmed: the law expert confirms each one. --dry lists only.
    if (!values.file) throw new Error('link-cases needs --file <pack.json>');
    const pack = Pack.parse(
      JSON.parse(fs.readFileSync(path.resolve(process.env.INIT_CWD ?? process.cwd(), values.file), 'utf8')),
    );
    if (!pack.subject) throw new Error('the pack needs a "subject" (the concept list subject, e.g. "ADR")');
    type Ref = { kind: 'section' | 'article'; act: string | null; number: string };
    const concepts = (
      await library.query<{ id: string; name: string; subject: string; aliases: string[]; sections: Ref[] | null }>(
        `select lc.id, lc.name, lc.subject, lc.aliases,
                json_agg(json_build_object('kind', case when k.article is not null then 'article' else 'section' end,
                                           'act', case when k.article is not null then null else k.act_name end,
                                           'number', upper(coalesce(k.section, k.article)))) filter (where k.id is not null) as sections
           from legal_concepts lc left join concept_links l on l.concept_id = lc.id and l.kind = 'key_section' left join chunks k on k.id = l.chunk_id
          group by lc.id`,
      )
    ).rows.map((r) => ({ ...r, sections: r.sections ?? [] }));
    const held = (
      await library.query<{ id: string; title: string; year: number | null }>(
        "select id, title, extract(year from decided_on)::int as year from sources where type = 'judgment' and status <> 'retired'",
      )
    ).rows;
    const name = new Map(concepts.map((k) => [k.id, k.name]));
    const tally = { linked: 0, already: 0, noTopic: 0, notInLibrary: 0 };
    for (const c of pack.cases) {
      const matches = held.filter((h) =>
        c.titleWords?.length
          ? c.titleWords.every((w) => h.title.toLowerCase().includes(w.toLowerCase()))
          : caseMatches(c.name, h.title),
      );
      const src = matches.find((h) => !c.year || h.year === c.year) ?? (c.year ? undefined : matches[0]);
      const label = `${c.name.slice(0, 60)}${c.year ? ` (${c.year})` : ''}`;
      if (!src) {
        tally.notInLibrary++;
        console.log(`  ${label}: not in the library`);
        continue;
      }
      const links = linkCase(
        { ...c, acts: pack.acts.filter((a) => a.units.includes(c.unit)).map((a) => a.name) },
        concepts,
        pack.subject,
      );
      if (!links.length) {
        tally.noTopic++;
        console.log(`  ${label}: NO TOPIC (note: "${c.topic}"); name one in the pack's "concepts"`);
        continue;
      }
      for (const l of links) {
        let added = 0;
        if (!values.dry) {
          added =
            (
              await library.query(
                "insert into concept_links (concept_id, source_id, kind) values ($1, $2, 'leading_case') on conflict do nothing",
                [l.conceptId, src.id],
              )
            ).rowCount ?? 0;
        }
        if (values.dry || added) tally.linked++;
        else tally.already++;
        console.log(
          `  ${label} → ${name.get(l.conceptId)} (${l.reason})${!values.dry && !added ? ' [already linked]' : ''}`,
        );
      }
    }
    console.log(
      `${tally.linked} link(s) ${values.dry ? 'to add (dry run)' : 'added, unconfirmed'}; ${tally.already} already there; ${tally.noTopic} case(s) with no topic; ${tally.notInLibrary} not in the library.`,
    );
  } else if (command === 'relink') {
    // Upkeep (0012): official copies that replaced a Kanoon text before the Kanoon copy was kept on record forgot its
    // link, so a lookup could load the case again. The Kanoon files are still in storage: each one no source uses is
    // matched to its case (parties, date, court) and kept as a copy. Nothing is fetched or billed. --dry lists only.
    const storage = storageFrom(config);
    const used = new Set(
      (
        await library.query<{ key: string }>(
          'select storage_key as key from sources where storage_key is not null union select storage_key from source_copies',
        )
      ).rows.map((r) => r.key),
    );
    const keys = (await storage.list('sources/indian_kanoon/')).filter((k) => k.endsWith('.json') && !used.has(k));
    const held = await heldJudgments(library);
    let linked = 0;
    for (const key of keys) {
      const doc = JSON.parse(new TextDecoder().decode(await storage.get(key))) as KanoonDoc;
      const match = matchHeldCase(
        { title: doc.title, docsource: doc.docsource ?? null, publishdate: doc.publishdate ?? null },
        held,
      );
      if (match?.kind !== 'same') {
        console.log(
          `  ${doc.title}: ${match ? `may be ${match.held.title}; not linked, check by hand` : 'no such case in the library'}`,
        );
        continue;
      }
      console.log(`  ${doc.title} → ${match.held.title}`);
      if (values.dry) continue;
      const hash = path.basename(key, '.json');
      const r = await library.query(
        `insert into source_copies (college_id, source_id, origin, url, storage_key, content_hash, citation, scanned, agreement, in_use)
         values (global_college(), $1, 'indian_kanoon', $2, $3, $4, null, false, null, false)
         on conflict (source_id, content_hash) do nothing`,
        [match.held.sourceId, kanoonUrl(doc.tid), key, hash],
      );
      linked += r.rowCount ?? 0;
    }
    console.log(
      `${keys.length} Kanoon file(s) no source uses; ${values.dry ? 'dry run, nothing written' : `${linked} link(s) kept as copies`}.`,
    );
  } else if (command === 'terms') {
    // Library step 8 (0027): the terms of each place documents come from, how many works use them, and which still
    // have to be read. --grant <key> --ref "<email or letter, date>" records a permission: the place's material is
    // shown to teachers without the "permission pending" label, and its works and copies follow at once.
    if (values.grant) {
      // The permissions granted to CNLU (0028) carry one condition: the publisher's exact credit wording. A grant is
      // recorded only with those words, so a source is never shown without the credit it was given on.
      if (!values.ref || !values.credit)
        throw new Error(
          '--grant needs --credit "<the publisher\'s exact credit wording>" and --ref "<the letter or email, and its date>"',
        );
      const r = await library.query(
        `update library_terms set licence = 'permission-granted', use_scope = 'any', credit = $3,
                permission_ref = 'Granted to CNLU: ' || $2, licence_evidence = $2, checked_on = current_date,
                updated_at = now()
          where key = $1 returning key`,
        [values.grant, values.ref, values.credit],
      );
      if (!r.rowCount) throw new Error(`No terms are kept for "${values.grant}"`);
      console.log(`Permission recorded for ${values.grant}, with the credit: ${values.credit}`);
    }
    const rows = (
      await library.query<{
        key: string;
        licence: string;
        use_scope: string;
        checked_on: string | null;
        works: number;
        copies: number;
      }>(
        `select t.key, t.licence, t.use_scope::text, to_char(t.checked_on, 'YYYY-MM-DD') as checked_on,
                (select count(*)::int from sources s where coalesce(s.via, s.origin::text) = t.key and s.status <> 'retired') as works,
                (select count(*)::int from source_copies c where coalesce(c.via, c.origin::text) = t.key) as copies
           from library_terms t order by (t.licence in ('terms-not-verified', 'permission-granted-credit-pending')) desc, works desc, t.key`,
      )
    ).rows;
    for (const r of rows)
      console.log(
        `  ${r.key.padEnd(36)} ${r.licence.padEnd(22)} ${r.use_scope.padEnd(13)} ${String(r.works).padStart(5)} works ${String(r.copies).padStart(5)} copies  ${r.checked_on ? `read ${r.checked_on}` : 'NOT READ'}`,
      );
    const open = rows.filter((r) => r.licence === 'terms-not-verified' && r.works + r.copies > 0);
    if (open.length) console.log(`Terms still to read for material held: ${open.map((r) => r.key).join(', ')}.`);
    const wording = rows.filter((r) => r.licence === 'permission-granted-credit-pending');
    if (wording.length)
      console.log(
        `Granted to CNLU, the exact credit wording still to record (shown as "permission pending" until then): ${wording.map((r) => r.key).join(', ')}.`,
      );
  } else if (command === 'identifiers') {
    // Library step 7: identifiers, work and unit addresses for what is already held (new loads get them in
    // finishSource). --acts first asks India Code for the number of each Act loaded without it, matching the Act by
    // the exact file it was loaded from (names only leave the app). --dry runs it all and rolls back.
    const c = await library.connect();
    try {
      await c.query('begin');
      if (values.acts) {
        const indiaCode = indiaCodeFrom(config);
        const acts = (
          await c.query<{ id: string; act_name: string; url: string; details: Record<string, unknown> }>(
            `select id, act_name, url, details from sources
              where type = 'act' and origin = 'india_code' and status <> 'retired' and act_name is not null
                and url like 'https://indiacode.gov.in/%' and details->>'actNo' is null
                and ($1::uuid is null or id = $1::uuid)`,
            [values.source?.[0] ?? null],
          )
        ).rows;
        for (const a of acts) {
          let match: IndiaCodeAct | null = null;
          for (const cand of await indiaCode.findCentralActs(a.act_name))
            if ((await indiaCode.englishPdf(cand.itemId)) === a.url) {
              match = cand;
              break;
            }
          const d = match ? actDetails(match) : null;
          console.log(
            `  ${a.act_name}: ${d?.actNo ? `Act No. ${d.actNo} of ${d.actYear}` : 'no India Code entry has this exact file; left without a number'}`,
          );
          if (d?.actNo)
            await c.query('update sources set details = details || $2::jsonb where id = $1', [a.id, JSON.stringify(d)]);
        }
      }
      const ids = (
        await c.query<{ id: string; title: string }>(
          `select id, title from sources where visibility = 'shared' and status not in ('retired', 'processing')
             and ($1::uuid is null or id = $1::uuid) order by type, title`,
          [values.source?.[0] ?? null],
        )
      ).rows;
      let keyed = 0,
        units = 0,
        identifiers = 0;
      for (const s of ids) {
        const r = await assignIdentifiers(c, s.id);
        identifiers += r.identifiers;
        units += r.unitKeys;
        if (r.workKey) keyed++;
        else console.log(`  no address: ${s.title}${r.keyHeldBy ? ` (its address is held by ${r.keyHeldBy})` : ''}`);
      }
      console.log(
        `${ids.length} source(s): ${keyed} with an address, ${identifiers} identifier(s), ${units} unit address(es) set${values.dry ? '; dry run, rolled back' : ''}.`,
      );
      await c.query(values.dry ? 'rollback' : 'commit');
    } catch (err) {
      await c.query('rollback');
      throw err;
    } finally {
      c.release();
    }
  } else if (command === 'duplicates') {
    // Library step 6 (0026): every pair of works the library may hold twice, by file, paragraphs, citation, parties
    // and date, or Act. Each open pair is put to the editor (review screen); nothing is merged. --dry lists only.
    const pairs = await findDuplicates(library, { sourceId: values.source?.[0] });
    const titles = new Map(
      (
        await library.query<{ id: string; title: string; status: string; origin: string }>(
          'select id, title, status::text, origin::text from sources where id = any($1::uuid[])',
          [pairs.flatMap((p) => [p.keepId, p.otherId])],
        )
      ).rows.map((r) => [r.id, `${r.title} [${r.origin}, ${r.status}]`]),
    );
    for (const p of pairs)
      console.log(
        `  keep   ${titles.get(p.keepId)} ${p.keepId}\n  ask on ${titles.get(p.otherId)} ${p.otherId}\n         found by: ${p.signals.map((x) => signalText(x, p.overlap)).join('; ')}`,
      );
    if (values.dry) console.log(`${pairs.length} possible duplicate pair(s); dry run, nothing written.`);
    else {
      const r = await recordDuplicates(library, pairs);
      console.log(
        `${pairs.length} possible duplicate pair(s): ${r.added} new, ${r.updated} with a new signal, ${r.answered} already answered by the editor; ${r.asked} question(s) now on the review screen.`,
      );
    }
  } else if (command === 'pack') {
    if (!values.file) throw new Error('pack needs --file <pack.json>');
    const file = path.resolve(process.env.INIT_CWD ?? process.cwd(), values.file);
    const pack = Pack.parse(JSON.parse(fs.readFileSync(file, 'utf8')));
    console.log(
      `${pack.course} (${pack.outline}): ${pack.acts.length} Acts, ${pack.cases.length} cases${values.dry ? ' (dry run)' : ''}`,
    );
    const items: LoadItem[] = [
      ...(values.only === 'cases' ? [] : pack.acts).map((a) => ({
        key: `act:${a.name}, ${a.year}`,
        input: { kind: 'act', act: a },
      })),
      ...(values.only === 'acts' ? [] : pack.cases).map((c) => ({
        key: `case:${c.name}${c.year ? ` (${c.year})` : ''}`,
        input: { kind: 'case', case: c },
      })),
    ];
    if (values.dry) await dryCli('pack', items);
    else {
      const run = await runCli('pack', items, {
        file: path.relative(process.cwd(), file),
        course: pack.course,
        only: values.only ?? null,
      });
      if (run) {
        const editor = (
          await library.query<{ key: string; detail: string | null }>(
            `select key, coalesce(detail, outcome) as detail from ingest_run_items
              where run_id = $1 and (status = 'failed' or outcome = any($2)) order by seq`,
            [run.runId, [...NEEDS_EDITOR]],
          )
        ).rows;
        if (editor.length) {
          console.log(`${editor.length} item(s) need the library editor:`);
          for (const e of editor) console.log(`  ${e.key}: ${e.detail}`);
          process.exitCode = 2;
        }
      }
    }
  } else if (command === 'escr') {
    // Step 13: a year of the Supreme Court Reports, one judgment per item, in the report's order (volume, page).
    const year = Number(values.year);
    if (!Number.isInteger(year) || year < 1950) throw new Error('escr needs --year <yyyy> (1950 or later)');
    const limit = values.limit ? Number(values.limit) : undefined;
    const records = (await escrFrom(storageFrom(config), config).catalog(year))
      .sort((a, b) => a.path.localeCompare(b.path, 'en', { numeric: true }))
      .slice(0, limit);
    const items = records.map((r) => ({ key: `escr:${r.path}`, input: { record: r, finish: !!values.finish } }));
    if (values.dry) await dryCli('escr', items);
    else {
      const s = await runCli('escr', items, { year, limit: limit ?? null, finish: !!values.finish });
      // Each new judgment's links were written as it loaded; match them (and older citations of it) now.
      if (s) printMatch(await matchLinks(library));
    }
  } else if (command === 'cited') {
    // Step 19: load the cited cases a two-key check found on Kanoon (`links --missing --check-kanoon`), from its file:
    // confirmed ones, and candidates that must print one of the case's report numbers. No new search; each Kanoon
    // document is fetched once. Claude is not asked (unless --live): labels and opinion checks go by batch after.
    if (!values.from) throw new Error('cited needs --from <check file> (from links --missing --check-kanoon)');
    const file = path.resolve(process.env.INIT_CWD ?? process.cwd(), values.from);
    const [head, ...lines] = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
    if (!head?.startsWith('rank,our_name,our_year,outcome,') || !head.endsWith(',report_numbers'))
      throw new Error(`${file} is not a check file from links --missing --check-kanoon`);
    const cellsOf = (line: string) => [...line.matchAll(/"((?:[^"]|"")*)"/g)].map((m) => m[1]!.replace(/""/g, '"'));
    const sc = (ids: string[]) => ids.some((i) => /^(?:scr|scc|neutral):/.test(i) || /^air:\d{4}-sc-/.test(i));
    const items = lines
      .map(cellsOf)
      .filter((r) => r[3] === 'confirmed' || r[3] === 'candidate')
      // --only <tid,…>: just these Kanoon documents of the file (a second try at a few).
      .filter((r) => !values.only || values.only.split(',').includes(/\/doc\/(\d+)\//.exec(r[6]!)?.[1] ?? ''))
      .slice(0, values.limit ? Number(values.limit) : undefined)
      .map((r) => {
        const tid = Number(/\/doc\/(\d+)\//.exec(r[6]!)?.[1]);
        const ids = r[11]!.split(' ').filter(Boolean);
        const year = Number(/(\d{4}) INSC/.exec(r[8]!)?.[1] ?? /\[(\d{4})\]/.exec(r[8]!)?.[1]);
        return {
          key: `kanoon:${tid}`,
          input: {
            tid,
            name: r[1]!,
            ids,
            supremeCourt: sc(ids),
            confirmed: r[3] === 'confirmed',
            official: r[8] && year ? { citation: r[8], year } : null,
          },
        };
      });
    if (values.dry) await dryCli('cited', items);
    else {
      const s = await runCli('cited', items, { from: path.basename(file), limit: values.limit ?? null });
      if (s) printMatch(await matchLinks(library));
    }
  } else if (command === 'runs') {
    // Step 12: the logbook of loads. --run shows one; --retry loads its failed and unstarted items again.
    if (values.retry) {
      const run = (await listRuns(library, { id: values.retry }))[0];
      if (!run) throw new Error(`run ${values.retry} not found`);
      const a = adapters[run.adapter];
      if (!a)
        throw new Error(
          `run ${values.retry} (${run.adapter}) was started by the worker: it retries its own jobs, and the editor can press "Load again"`,
        );
      const s = await retryRun(library, values.retry, a.handler, {
        usage,
        log: (l) => console.log(l),
        parallel,
        limits,
      });
      if (s) printSummary(s);
      else console.log('Nothing to retry: every item of that run is done or skipped.');
    } else {
      const rows = await listRuns(library, { id: values.run, limit: Number(values.limit ?? 20) });
      if (!rows.length) console.log('No loads recorded yet.');
      for (const r of rows) {
        const c = r.counts;
        console.log(
          `${r.id}  ${ago(r.startedAt)}  ${r.adapter} v${r.adapterVersion} (${r.startedBy})  ${r.status.toUpperCase()}  ${c.items ?? 0} item(s): ${c.done ?? 0} done, ${c.skipped ?? 0} skipped, ${c.failed ?? 0} failed, ${c.pending ?? 0} not tried  ${usd(r.costMicroUsd)}${r.finishedAt ? `  ${Math.round((r.finishedAt.getTime() - r.startedAt.getTime()) / 1000)}s` : ''}`,
        );
        if (!values.run) continue;
        if (r.retryOf) console.log(`  retry of ${r.retryOf}`);
        console.log(`  arguments ${JSON.stringify(r.args)}`);
        if (r.note) console.log(`  ${r.note}`);
        if (c.outcomes && Object.keys(c.outcomes).length)
          console.log(
            `  outcomes: ${Object.entries(c.outcomes)
              .map(([k, n]) => `${n} ${k}`)
              .join(', ')}`,
          );
        const extra = Object.entries(c).filter(
          ([k]) => !['items', 'done', 'skipped', 'failed', 'pending', 'outcomes'].includes(k),
        );
        if (extra.length) console.log(`  batch answers: ${extra.map(([k, n]) => `${k} ${n}`).join(', ')}`);
        const q = qualityLine(r.quality);
        if (q) console.log(`  wrote ${q}`);
        const items = (
          await library.query<{
            key: string;
            status: string;
            outcome: string | null;
            detail: string | null;
            error_code: string | null;
            error: string | null;
            cost: string;
          }>(
            `select key, status, outcome, detail, error_code, error, cost_micro_usd as cost from ingest_run_items where run_id = $1 order by seq`,
            [r.id],
          )
        ).rows;
        for (const i of items)
          console.log(
            `  [${i.status}] ${i.key}: ${i.status === 'failed' ? `${i.error_code} ${i.error}` : (i.detail ?? i.outcome ?? '')}${Number(i.cost) ? ` (${usd(Number(i.cost))})` : ''}`,
          );
      }
    }
  } else {
    console.error(
      'Usage: pnpm library finish (--all | --source <id>) | relabel (--all | --source <id>) [--batch [--again]] | batches | label-eval [--rules] [--exclude <id>] | kanoon --tid <n> | gaps [--state …] | lookup (--question "…" [--as <email>] | --gap <id>) | pack --file <pack.json> [--only acts|cases] [--dry] | official [--source <id>] [--dry] | resplit [--source <id>] [--no-label] | terms [--grant <key> --credit "…" --ref "…"] | identifiers [--source <id>] [--acts] [--dry] | duplicates [--source <id>] [--dry] | runs [--run <id>] [--retry <id>] | escr --year <yyyy> [--limit n] [--finish] [--dry] | opinions [--source <id>] [--again] [--ask] | vector-eval [--sample n] [--no-questions] | links (--all | --source <id>) | links --match | links --report',
    );
    process.exitCode = 1;
  }
  const spent = await library.query<{ provider: string; calls: number; cost: string }>(
    "select provider, count(*)::int calls, sum(cost_micro_usd) cost from usage where created_at > now() - interval '1 hour' group by provider",
  );
  for (const r of spent.rows)
    console.log(`last hour: ${r.provider} ${r.calls} calls, US$${(Number(r.cost) / 1e6).toFixed(4)}`);
} finally {
  await library.end();
}
