/**
 * The loads the command line runs, one handler per kind of item (library plan step 12). Each item is self-contained
 * JSON (a Kanoon document id, an Act's name and year, a source id …), so the logbook (`ingest_run_items`) can load
 * it again: `pnpm library runs --retry <run>` replays the failed and unstarted items with the same handler.
 * Every AI or search service an item uses is built with the item's usage sink, so its cost goes to the item and
 * the run. With `dry`, the pack and official handlers only search (nothing fetched or written) and are called
 * without a run.
 */
import type pg from 'pg';
import { z } from 'zod';
import {
  caseMatches,
  checkEscrRecord,
  escrPages,
  escrTitle,
  kanoonToJudgment,
  longEnoughFor,
  MIN_CHARS_PER_OFFICIAL_PAGE,
  parseCitations,
  pdfToJudgment,
  pickAct,
  pickCaseHit,
  pickEscrByDate,
  pickEscrRecord,
  readEscrFront,
  sameAct,
  splitJudgment,
  titleQuery,
  type EscrRecord,
  type KanoonDoc,
} from '@nyaai/legal';
import { PROMPTS } from '@nyaai/prompts';
import type { Config } from '../src/config.ts';
import type { UsageSink } from '../src/services/usage/index.ts';
import {
  batchGatewayFrom,
  escrFrom,
  gatewayFrom,
  indiaCodeFrom,
  kanoonFrom,
  storageFrom,
  voyageFrom,
} from '../src/services/factory/index.ts';
import type { Kanoon } from '../src/services/kanoon/index.ts';
import type { Escr } from '../src/services/escr/index.ts';
import type { Storage } from '../src/services/storage/index.ts';
import type { TokenAllowance } from '../src/services/voyage/index.ts';
import type { ItemContext, ItemHandler, ItemResult } from '../src/services/ingest/runs.ts';
import { pdfIsScanned, pdfLines } from '../src/services/ingest/extract.ts';
import { loadJudgmentPdf, type JudgmentPdfResult } from '../src/services/ingest/judgment-pdf.ts';
import { buildLinks } from '../src/services/ingest/links.ts';
import { finishSource, relabelSource } from '../src/services/ingest/finish.ts';
import {
  AlreadyHeldError,
  heldLinks,
  IncompleteJudgmentError,
  ingestKanoonJudgment,
  kanoonUrl,
  NotTheCitedCaseError,
} from '../src/services/ingest/kanoon.ts';
import { findCitedCase } from '../src/services/ingest/cited-case.ts';
import { loadIndiaCodeAct } from '../src/services/ingest/india-code.ts';
import { ingestSource } from '../src/services/ingest/source.ts';
import { submitLabelBatch } from '../src/services/ingest/batch-label.ts';
import { checkOpinions } from '../src/services/ingest/opinions.ts';

/** A course pack: the Acts and leading cases a course needs, listed by a person (reviewed by the library editor). */
export const PackAct = z.object({
  name: z.string(),
  year: z.number().int(),
  units: z.array(z.string()).default([]),
  note: z.string().optional(),
});
export /** A cited case found on Kanoon by the two-key check (step 19, `links --missing --check-kanoon`). */
const CitedCase = z.object({
  tid: z.number().int().positive(),
  name: z.string(),
  ids: z.array(z.string()),
  supremeCourt: z.boolean(),
  /** Confirmed on the official report's date; a candidate (false) is loaded only if it prints one of `ids`. */
  confirmed: z.boolean(),
  /** The official report the check found: its printed citation and the year to look it up in. */
  official: z.object({ citation: z.string(), year: z.number().int() }).nullable(),
});

const PackCase = z.object({
  name: z.string(),
  year: z.number().int().nullable().default(null),
  court: z.enum(['SC', 'any']).default('SC'),
  /** Words that must all be in Kanoon's title, for a case with no "v." ("In Re: …"). */
  titleWords: z.array(z.string()).optional(),
  unit: z.string(),
  topic: z.string(),
  note: z.string().optional(),
  /** Topics (concept names) a person chose for this case, when its note names neither a section nor a topic. */
  concepts: z.array(z.string()).optional(),
});
export const Pack = z.object({
  course: z.string(),
  outline: z.string(),
  /** The concept list's subject for this course ("ADR", "Property"): section numbers link within it only. */
  subject: z.string().optional(),
  acts: z.array(PackAct),
  cases: z.array(PackCase),
});

/** Outcomes that need the library editor (the pack command exits with 2 when any item ends this way). */
export const NEEDS_EDITOR = new Set([
  'not_found',
  'ambiguous',
  'no_pdf',
  'missing_sections',
  'mismatch',
  'citation_mismatch',
]);

export interface Adapter {
  version: string;
  /** Inputs are the JSON kept in the logbook; each handler reads the shape its own items were given. */
  handler: ItemHandler<unknown>;
}

const secs = (t: number) => `${(Date.now() - t) / 1000}s`;
const pct = (n: number | null) => (n === null ? '—' : `${Math.round(n * 100)}%`);
/** The official report's citations: "[2014] 13 S.C.R. 895; 2014 INSC 809". */
const escrCitation = (r: EscrRecord) => [r.citation, r.neutralCitation].filter(Boolean).join('; ') || null;

export function describePdf(r: JudgmentPdfResult): string {
  if (r.kind === 'loaded')
    return `${r.replaced ? 'official text now in use' : 'loaded from the official report'}${r.scanned ? ' (SCANNED copy: check quotes)' : ''}, ${r.paragraphs} paragraphs, ${r.opinions.join(' + ')}${r.replaced ? `; ${r.keptIds} paragraph ids and ${r.keptRoles} labels kept; agrees ${pct(r.agreement)}` : ''}; ${r.status}`;
  if (r.kind === 'kept_existing')
    return `official copy is a scan: kept the cleaner text, added the official copy and citations (agrees ${pct(r.agreement)})`;
  if (r.kind === 'mismatch')
    return `NOT THE SAME TEXT: only ${pct(r.agreement)} of the current text is in the official copy; nothing changed`;
  return `already loaded as ${r.sourceId}`;
}
const pdfOutcome = (r: JudgmentPdfResult) =>
  r.kind === 'loaded'
    ? r.replaced
      ? 'official_in_use'
      : 'loaded'
    : r.kind === 'kept_existing'
      ? 'scan_kept_beside'
      : r.kind;
const pdfSource = (r: JudgmentPdfResult) => ('sourceId' in r ? r.sourceId : null);

/** The versions behind what a run writes (kept with its arguments). */
export const runVersions = (config: Config) => ({
  labeller: PROMPTS['labeller.roles'].version,
  embedModel: config.VOYAGE_EMBED_MODEL,
});

export function loadAdapters(
  config: Config,
  /** `storage` and `escr` stand in for the real ones in tests. */
  base: {
    library: pg.Pool;
    progress?: (s: string) => void;
    storage?: Storage;
    escr?: Escr;
    /** Shared by every item's Voyage client: the run stops when it is spent (`--max-voyage-tokens`). */
    voyageAllowance?: TokenAllowance;
  },
  opts: {
    dry?: boolean;
    /**
     * Ask Claude while loading (full price). Off by default (owner, 2027-01-02): nobody waits on a library load, so
     * its labels and opinion checks go later by batch at half price (`relabel --all --batch`, `opinions --batch`);
     * a load never pays full price because someone forgot a switch.
     */
    live?: boolean;
  } = {},
): Record<string, Adapter> {
  const { library } = base;
  const storage = base.storage ?? storageFrom(config);
  const gateway = opts.live ? gatewayFrom(config) : null;
  const escr: Escr = base.escr ?? escrFrom(storage, config);
  const indiaCode = indiaCodeFrom(config);
  /** What finishing a source needs, with this item's usage sink. */
  const depsFor = (usage: UsageSink) => ({
    library,
    voyage: voyageFrom(config, usage, { allowance: base.voyageAllowance }),
    gateway,
    usage,
    embedModel: config.VOYAGE_EMBED_MODEL,
    progress: base.progress,
  });
  const loadOfficial = (ctx: ItemContext, record: EscrRecord, caseName: string, replace: string | null) =>
    escr.pdf(record).then(({ bytes, url }) =>
      loadJudgmentPdf(
        {
          bytes,
          url,
          origin: 'court_site',
          citation: escrCitation(record),
          hint: { caseName, decidedOn: record.decidedOn, court: 'Supreme Court of India' },
        },
        { ...depsFor(ctx.usage), storage },
        { replace },
      ),
    );
  const needGateway = () => {
    if (!opts.live)
      throw Object.assign(
        new Error('Asks Claude now, at full price: add --live, or send it by batch at half price (--batch)'),
        { code: 'NOT_LIVE' },
      );
    if (!gateway)
      throw Object.assign(new Error('Needs ANTHROPIC_API_KEY (with credits): it asks the labeller'), {
        code: 'NO_KEY',
      });
    return gateway;
  };

  /** One adapter, typed by its own input. */
  const def = <I>(a: { version: string; handler: ItemHandler<I> }): Adapter => a as unknown as Adapter;
  const adapters: Record<string, Adapter> = {
    /**
     * Stages 5–7 (label, embed, gate) for a source still processing. `noLabel`: no online labeller; the paragraphs the
     * rules could not place stay "not sure" for `pnpm library relabel --batch` (half price).
     */
    finish: def({
      version: '1',
      handler: async ({ sourceId, noLabel }: { sourceId: string; noLabel?: boolean }, ctx) => {
        const t = Date.now();
        const r = await finishSource(sourceId, { ...depsFor(ctx.usage), ...(noLabel ? { gateway: null } : {}) });
        return {
          outcome: r.status,
          sourceIds: [sourceId],
          detail: `${r.labelled} labelled, ${r.embedded} embedded, ${r.needsReview} need review; ${r.status} (${secs(t)})`,
        };
      },
    }),

    /** The labeller again on a judgment's "not sure" paragraphs. */
    relabel: def({
      version: '1',
      handler: async ({ sourceId }: { sourceId: string }, ctx) => {
        const r = await relabelSource(sourceId, { ...depsFor(ctx.usage), gateway: needGateway() });
        if (r.kind === 'skipped') return { outcome: r.reason, skipped: true };
        return {
          outcome: 'relabelled',
          sourceIds: [sourceId],
          detail: `${r.asked} asked, ${r.placed} placed, ${r.asked - r.placed} still not sure`,
        };
      },
    }),

    /**
     * The same question as a batch at half price (step 10). The run records the sending; the answers' cost and what
     * they placed are added to it when `pnpm library batches` applies them.
     */
    relabel_batch: def({
      version: '1',
      handler: async ({ sourceIds, again }: { sourceIds: string[] | null; again?: boolean }, ctx) => {
        const batches = batchGatewayFrom(config);
        if (!batches)
          throw Object.assign(new Error('Needs ANTHROPIC_API_KEY (with credits): it asks the labeller'), {
            code: 'NO_KEY',
          });
        const r = await submitLabelBatch(library, batches, {
          sourceIds: sourceIds ?? undefined,
          loadRunId: ctx.runId,
          again: !!again,
        });
        if (!r.batchId)
          return {
            outcome: 'nothing_to_send',
            skipped: true,
            detail: 'no "not sure" paragraphs this labeller has not already been asked about (--again asks again)',
          };
        return {
          outcome: 'submitted',
          detail: `sent ${r.paragraphs} "not sure" paragraph(s) of ${r.sources} judgment(s) in ${r.requests} request(s), ${r.batchIds.length === 1 ? `batch ${r.batchId}` : `${r.batchIds.length} batches (${r.batchIds.join(', ')})`}; run \`pnpm library batches\` to apply the answers (usually within an hour, at most 24)`,
        };
      },
    }),

    /** One judgment from Indian Kanoon (provisional, expiring). */
    kanoon: def({
      version: '1',
      handler: async ({ tid }: { tid: number }, ctx) => {
        const t = Date.now();
        try {
          const r = await ingestKanoonJudgment(tid, {
            ...depsFor(ctx.usage),
            kanoon: kanoonFrom(config, ctx.usage),
            storage,
          });
          return {
            outcome: 'loaded',
            sourceIds: [r.sourceId],
            detail: `${r.caseName}, ${r.paragraphs} paragraphs; ${r.status} (${secs(t)})`,
          };
        } catch (err) {
          if (err instanceof AlreadyHeldError)
            return { outcome: 'already_held', skipped: true, detail: `already in the library as ${err.sourceId}` };
          throw err;
        }
      },
    }),

    /** A statute split again from its stored original, then finished (after a splitter fix). */
    reload: def({
      version: '1',
      handler: async ({ sourceId }: { sourceId: string }, ctx) => {
        const t = Date.now();
        // Read the status before the split marks the source as processing.
        const wasProvisional =
          (await library.query<{ status: string }>('select status from sources where id = $1', [sourceId])).rows[0]
            ?.status === 'provisional';
        const split = await ingestSource(sourceId, { library, storage, allowFile: true, progress: base.progress });
        if (split.kind === 'duplicate')
          return { outcome: 'duplicate', skipped: true, detail: `duplicate of ${split.duplicateOf}` };
        // A source that was provisional (auto-loaded, not yet confirmed by the editor) stays provisional.
        const done = await finishSource(sourceId, { ...depsFor(ctx.usage), provisional: wasProvisional });
        return {
          outcome: split.missing.length ? 'missing_sections' : 'reloaded',
          sourceIds: [sourceId],
          detail: `${split.units} units, ${split.removed} removed${split.missing.length ? `, MISSING sections ${split.missing.join(', ')}` : ''}; ${done.status} (${secs(t)})`,
        };
      },
    }),

    /** A statute file or link, stages 1–4 (`pnpm ingest:source`). */
    statute_file: def({
      version: '1',
      handler: async ({ sourceId }: { sourceId: string }) => {
        const r = await ingestSource(sourceId, { library, storage, allowFile: true, progress: base.progress });
        if (r.kind === 'duplicate')
          return { outcome: 'duplicate', skipped: true, detail: `duplicate of ${r.duplicateOf}` };
        return {
          outcome: r.missing.length ? 'missing_sections' : 'split',
          sourceIds: [sourceId],
          detail: `${r.units} units from ${r.pages} pages${r.missing.length ? `, MISSING sections ${r.missing.join(', ')}` : ''}`,
        };
      },
    }),

    /**
     * A stored judgment split again (after a splitter fix): rewritten only when its paragraphs change. `noLabel`: no
     * Claude now; changed paragraphs the rules cannot place stay "not sure" and a judgment with more than one judge
     * stays "pending" (no paragraph counts as the majority) until `relabel --all --batch` and `opinions --batch` (half
     * price). Embedding still runs (Voyage).
     */
    resplit: def({
      version: '1',
      handler: async ({ sourceId, noLabel }: { sourceId: string; noLabel?: boolean }, ctx) => {
        const deps = { ...depsFor(ctx.usage), ...(noLabel ? { gateway: null } : {}) };
        const src = (
          await library.query<{
            title: string;
            url: string | null;
            storage_key: string;
            origin: string;
            citation: string | null;
            court: string | null;
            decided: string | null;
            status: string;
          }>(
            `select title, url, storage_key, origin, citation, court, to_char(decided_on, 'YYYY-MM-DD') as decided, status
               from sources where id = $1`,
            [sourceId],
          )
        ).rows[0];
        if (!src) throw new Error(`source ${sourceId} not found`);
        if (src.origin === 'indian_kanoon') {
          const raw = JSON.parse(new TextDecoder().decode(await storage.get(src.storage_key))) as KanoonDoc;
          const fresh = splitJudgment(kanoonToJudgment(raw)).chunks.map((c) => c.text);
          const stored = (
            await library.query<{ text: string }>('select text from chunks where source_id = $1 order by seq', [
              sourceId,
            ])
          ).rows.map((r) => r.text);
          if (fresh.length === stored.length && fresh.every((t, i) => t === stored[i]))
            return { outcome: 'unchanged', skipped: true };
          const tid = Number(/\/doc\/(\d+)\//.exec(src.url ?? '')?.[1]);
          // The stored copy stands in for Kanoon, so nothing is fetched or billed.
          const fromStorage = { search: async () => [], doc: async () => raw } satisfies Kanoon;
          const r = await ingestKanoonJudgment(
            tid,
            { ...deps, kanoon: fromStorage, storage },
            { knownName: src.title, nameVerified: true },
          );
          return {
            outcome: 'resplit',
            sourceIds: [sourceId],
            detail: `${src.title}: ${stored.length} → ${r.paragraphs} paragraphs`,
          };
        }
        // Official and uploaded PDFs, read again from storage.
        const bytes = await storage.get(src.storage_key);
        const hint = { caseName: src.title, decidedOn: src.decided, court: src.court };
        // Who wrote each paragraph matters as much as its words ("held" needs the majority). Compared with the
        // reader's own stored guess (read_opinion): chunks.opinion stays 'unknown' until the opinion check confirms
        // it (migration 0034), so comparing with it made every judgment still waiting look changed on every resplit.
        const fresh = splitJudgment(pdfToJudgment(await pdfLines(bytes), hint)).chunks.map(
          (c) => `${c.text}|${c.opinion}|${c.judge}`,
        );
        const stored = (
          await library.query<{ key: string }>(
            "select text || '|' || coalesce(read_opinion::text, opinion::text, 'null') || '|' || coalesce(judge, 'null') as key from chunks where source_id = $1 order by seq",
            [sourceId],
          )
        ).rows.map((r) => r.key);
        if (fresh.length === stored.length && fresh.every((t, i) => t === stored[i]))
          return { outcome: 'unchanged', skipped: true };
        const r = await loadJudgmentPdf(
          { bytes, url: src.url, origin: src.origin as 'court_site' | 'upload', citation: src.citation, hint },
          { ...deps, storage },
          { replace: sourceId, resplit: true, provisional: src.status === 'provisional' },
        );
        return {
          outcome: 'resplit',
          sourceIds: [sourceId],
          detail: `${src.title}: ${stored.length} → ${fresh.length} chunks; ${describePdf(r)}`,
        };
      },
    }),

    /**
     * Who wrote which opinion, checked (migration 0034). A judgment loaded before the Bench was kept gets it from its
     * stored copy (nothing fetched). Free unless `ask`: the self-checks run, and a judgment with more than one judge
     * stays pending until the labeller's own reading is asked for (`ask`) or one already kept for the same text exists.
     */
    opinions: def({
      version: '1',
      handler: async ({ sourceId, ask }: { sourceId: string; ask?: boolean }, ctx) => {
        const filled = await fillBench(sourceId);
        const r = await checkOpinions(sourceId, { library, gateway: ask ? needGateway() : null, usage: ctx.usage });
        if (r.status === 'not_a_judgment') return { outcome: r.status, skipped: true };
        return {
          outcome: r.status,
          sourceIds: [sourceId],
          detail: [filled && `Bench read from the stored copy (${filled})`, r.asked && 'labeller asked', ...r.problems]
            .filter(Boolean)
            .join('; '),
        };
      },
    }),

    /**
     * The citation map for one judgment (step 18, migration 0038): the cases its official report lists and the
     * citations in its paragraphs, matched to held judgments by two keys; the Articles and Acts it applies. Free: the
     * PDF is read again from storage.
     */
    /**
     * Step 19: a cited case the two-key check found on Kanoon, loaded by its Kanoon document (no new search). Its
     * official report, when the check found one: typeset, it is loaded instead (the better text); a scan is kept
     * beside the Kanoon text as the check on its words. Held already (its official copy's link) → skipped. A
     * candidate is kept only if its own report numbers include one of the case's. Links are written as it loads.
     */
    cited: def({
      version: '1',
      handler: async (input: z.infer<typeof CitedCase>, ctx) => citedCase(CitedCase.parse(input), ctx),
    }),

    links: def({
      version: '1',
      handler: async ({ sourceId }: { sourceId: string }, ctx) => {
        const r = await buildLinks(sourceId, { library, storage }, { runId: ctx.runId });
        if (r.status === 'not_a_judgment') return { outcome: r.status, skipped: true };
        return {
          outcome: r.frontMatter ? 'linked' : 'linked_text_only',
          sourceIds: [sourceId],
          detail: `${r.citesListed} cases listed, ${r.citesInText} citations in the text, ${r.articles} Article links, ${r.acts} Acts${r.unsettled ? `; ${r.unsettled} bare Article references left unlinked` : ''}`,
        };
      },
    }),

    /** A Kanoon copy of a Supreme Court judgment replaced by (or kept beside) the official report. */
    official: def({
      version: '1',
      handler: async ({ sourceId }: { sourceId: string }, ctx) => {
        const src = (
          await library.query<{ title: string; year: number | null; decided: string | null }>(
            `select title, extract(year from decided_on)::int as year, to_char(decided_on, 'YYYY-MM-DD') as decided
               from sources where id = $1`,
            [sourceId],
          )
        ).rows[0];
        if (!src) throw new Error(`source ${sourceId} not found`);
        if (!src.year) return { outcome: 'no_date', skipped: true, detail: `${src.title}: no decision date` };
        const candidates = await escr.candidates(src.year);
        const record =
          pickEscrRecord(src.title, candidates, { year: src.year }) ??
          (src.decided ? pickEscrByDate(src.title, candidates, src.decided) : null);
        if (!record)
          return {
            outcome: 'not_in_official_report',
            skipped: true,
            detail: `${src.title}: not in the official report`,
          };
        if (opts.dry)
          return {
            outcome: 'found',
            detail: `${src.title}: ${record.citation ?? ''} ${record.neutralCitation ?? ''} — ${record.title}`,
          };
        const t = Date.now();
        const r = await loadOfficial(ctx, record, src.title, sourceId);
        return {
          outcome: pdfOutcome(r),
          sourceIds: [pdfSource(r)],
          detail: `${src.title}: ${describePdf(r)} (${secs(t)})`,
        };
      },
    }),

    /**
     * One judgment of the Supreme Court Reports by its eSCR catalogue entry (step 13). The citation and date its PDF
     * prints on the first page are checked against the catalogue (`checkEscrRecord`): a disagreement is recorded in
     * metadata_checks and the judgment waits for the editor. Stops after stage 4 unless `finish` (then embedded, with
     * no online labeller: the "not sure" paragraphs go to `relabel --batch` at half price). With `dry` the PDF is
     * read and checked, nothing written.
     */
    escr: def({
      version: '1',
      handler: async ({ record, finish }: { record: EscrRecord; finish?: boolean }, ctx) => {
        const name = escrTitle(record.title);
        if (!record.english) return { outcome: 'no_english', skipped: true, detail: `${name}: no English text` };
        const held = await heldEscr(record);
        if (held?.origin === 'court_site')
          return { outcome: 'already_held', skipped: true, detail: `${name}: already in the library as ${held.id}` };
        if (held)
          return {
            outcome: 'held_other_copy',
            skipped: true,
            detail: `${name}: held from ${held.origin} as ${held.id}; \`pnpm library official --source ${held.id}\` puts the official text in use`,
          };
        const t = Date.now();
        const { bytes, url } = await escr.pdf(record);
        const doc = await pdfLines(bytes);
        const checked = checkEscrRecord(
          record,
          readEscrFront(doc.pages[0]?.lines.map((l) => l.text) ?? []),
          doc.scanned,
        );
        const flags = checked.disagreements.length
          ? ` — CATALOGUE DISAGREES: ${checked.disagreements
              .map((d) => `${d.field} catalogue "${d.catalogue}", PDF "${d.document}" (${d.used} used)`)
              .join('; ')}`
          : '';
        if (opts.dry)
          return {
            outcome: flags ? 'citation_mismatch' : 'found',
            detail: `${name}: ${checked.citation ?? 'no citation'}${doc.scanned ? ' (scan)' : ''}${flags}`,
          };
        const r = await loadJudgmentPdf(
          {
            bytes,
            url,
            origin: 'court_site',
            citation: checked.citation,
            hint: { caseName: name, decidedOn: checked.decidedOn, court: 'Supreme Court of India' },
            doc,
          },
          { ...depsFor(ctx.usage), gateway: null, storage },
          { provisional: checked.disagreements.length > 0, finish: finish ?? false },
        );
        if (r.kind !== 'loaded')
          return {
            outcome: pdfOutcome(r),
            skipped: r.kind === 'duplicate',
            sourceIds: [pdfSource(r)],
            detail: `${name}: ${describePdf(r)}`,
          };
        // The citation map from the PDF just read (free); a failure here never fails the load.
        await buildLinks(r.sourceId, { library, storage }, { doc, runId: ctx.runId }).catch((e: unknown) =>
          base.progress?.(`links not built for ${r.sourceId}: ${e instanceof Error ? e.message : String(e)}`),
        );
        for (const d of checked.disagreements)
          await library.query(
            `insert into metadata_checks (source_id, field, catalogue, document, used, load_run_id)
             values ($1, $2, $3, $4, $5, $6)
             on conflict (source_id, field) do update
               set verdict = case when (metadata_checks.catalogue, metadata_checks.document, metadata_checks.used)
                                       = (excluded.catalogue, excluded.document, excluded.used)
                                  then metadata_checks.verdict else 'open' end,
                   catalogue = excluded.catalogue, document = excluded.document, used = excluded.used,
                   load_run_id = excluded.load_run_id`,
            [r.sourceId, d.field, d.catalogue, d.document, d.used, ctx.runId],
          );
        return {
          outcome: flags ? 'citation_mismatch' : r.status === 'processing' ? 'loaded_unfinished' : 'loaded',
          sourceIds: [r.sourceId],
          detail: `${name}: ${checked.citation ?? 'no citation'}, ${describePdf(r)}${flags} (${secs(t)})`,
        };
      },
    }),

    /** One Act or leading case of a course pack. */
    pack: def({
      version: '1',
      handler: async (
        input: { kind: 'act'; act: z.infer<typeof PackAct> } | { kind: 'case'; case: z.infer<typeof PackCase> },
        ctx,
      ): Promise<ItemResult> =>
        input.kind === 'act' ? packAct(PackAct.parse(input.act), ctx) : packCase(PackCase.parse(input.case), ctx),
    }),
  };

  /**
   * A judgment loaded before migration 0034 kept no Bench: read it from the stored copy the same way a load does
   * (Kanoon JSON or PDF; nothing fetched). Returns how many judges were found, or null when nothing was filled.
   */
  async function fillBench(sourceId: string): Promise<number | null> {
    const src = (
      await library.query<{
        bench: string[] | null;
        type: string;
        origin: string;
        storage_key: string | null;
        title: string;
        court: string | null;
        decided: string | null;
      }>(
        `select bench, type, origin, storage_key, title, court, to_char(decided_on, 'YYYY-MM-DD') as decided
           from sources where id = $1`,
        [sourceId],
      )
    ).rows[0];
    if (!src) throw new Error(`source ${sourceId} not found`);
    if (src.bench?.length || src.type !== 'judgment' || !src.storage_key) return null;
    let bench: string[];
    if (src.origin === 'indian_kanoon')
      bench = kanoonToJudgment(
        JSON.parse(new TextDecoder().decode(await storage.get(src.storage_key))) as KanoonDoc,
      ).bench;
    else if (src.storage_key.endsWith('.pdf'))
      bench = pdfToJudgment(await pdfLines(await storage.get(src.storage_key)), {
        caseName: src.title,
        decidedOn: src.decided,
        court: src.court,
      }).bench;
    else return null;
    if (!bench.length) return null;
    await library.query('update sources set bench = $2 where id = $1 and bench is null', [sourceId, bench]);
    return bench.length;
  }

  /**
   * The judgment this catalogue entry names, if the library has it: the same file, or the same Supreme Court Reports
   * or neutral citation on a judgment of the same date (a wrong catalogue citation can be another case's).
   */
  async function heldEscr(record: EscrRecord): Promise<{ id: string; origin: string } | null> {
    const cites = parseCitations([record.citation, record.neutralCitation].filter(Boolean).join('; '), {
      supremeCourt: true,
    })
      .filter((i) => i.scheme === 'scr' || i.scheme === 'neutral')
      .map((i) => `${i.scheme}:${i.normalized}`);
    return (
      (
        await library.query<{ id: string; origin: string }>(
          `select s.id, s.origin from sources s
            where s.type = 'judgment' and s.status <> 'retired' and (
                  s.url = $1
               or exists (select 1 from source_copies c where c.source_id = s.id and c.url = $1)
               or exists (select 1 from source_identifiers i where i.source_id = s.id
                           and ((i.scheme = 'escr_path' and i.normalized = lower($2))
                             or (i.scheme || ':' || i.normalized = any($3::text[])
                                 and (s.decided_on is null or $4::date is null or s.decided_on = $4::date)))))
            order by (s.origin = 'court_site') desc, s.created_at limit 1`,
          [escr.url(record), record.path, cites, record.decidedOn],
        )
      ).rows[0] ?? null
    );
  }

  async function packAct(a: z.infer<typeof PackAct>, ctx: ItemContext): Promise<ItemResult> {
    const have = (
      await library.query<{ id: string; act_name: string | null; act_year: number | null }>(
        "select id, act_name, act_year from sources where type = 'act' and status <> 'retired'",
      )
    ).rows.find((h) => h.act_name && sameAct(h.act_name, a.name) && (h.act_year === null || h.act_year === a.year));
    if (have) return { outcome: 'already_held', skipped: true, detail: 'already in the library' };
    const pick = pickAct({ name: a.name, year: a.year }, await indiaCode.findCentralActs(a.name));
    if (pick.kind !== 'one')
      return {
        outcome: pick.kind === 'ambiguous' ? 'ambiguous' : 'not_found',
        detail: `NOT LOADED (${pick.kind})${pick.kind === 'ambiguous' ? ` ${pick.acts.map((x) => x.pageUrl).join(' ')}` : ''}`,
      };
    if (opts.dry) return { outcome: 'found', detail: `found ${pick.act.title} (${pick.act.pageUrl})` };
    const t = Date.now();
    // A person listed this Act by name and year, so the official text goes live like any official upload.
    const r = await loadIndiaCodeAct(pick.act, { ...depsFor(ctx.usage), storage, indiaCode }, { provisional: false });
    if (r.kind === 'no_pdf') return { outcome: 'no_pdf', detail: 'India Code has no English PDF' };
    if (r.kind === 'duplicate')
      return { outcome: 'duplicate', skipped: true, detail: `same file as ${r.sourceId}`, sourceIds: [] };
    const missing = r.missing.length
      ? ` — MISSING sections ${r.missing.slice(0, 12).join(', ')}${r.missing.length > 12 ? '…' : ''}`
      : '';
    return {
      outcome: missing ? 'missing_sections' : 'loaded',
      sourceIds: [r.sourceId],
      detail: `${r.units} sections ${r.sourceId}${missing} (${secs(t)})`,
    };
  }

  async function citedCase(c: z.infer<typeof CitedCase>, ctx: ItemContext): Promise<ItemResult> {
    const record = c.official
      ? ((await escr.candidates(c.official.year)).find(
          (r) => [r.citation, r.neutralCitation].filter(Boolean).join('; ') === c.official!.citation,
        ) ?? null)
      : null;
    // Loaded by an earlier run: a copy too short for its official report (a headnote, loaded before the length check
    // existed) is replaced below; otherwise what the earlier run did not finish is finished (a stop mid-way, such as
    // a network stall, leaves a judgment not yet indexed, or without its official copy), and nothing is fetched again.
    const mine = (
      await library.query<{ id: string; status: string; chars: number; copies: number }>(
        `select s.id, s.status::text as status,
                coalesce((select sum(length(text)) from chunks where source_id = s.id and kind <> 'headnote'), 0)::int as chars,
                (select count(*)::int from source_copies where source_id = s.id) as copies
           from sources s where s.url = $1 and s.status <> 'retired'`,
        [kanoonUrl(c.tid)],
      )
    ).rows[0];
    // Its official copy held by another judgment: held already (the copy a short one carries does not count).
    if (record) {
      const url = escr.url(record);
      const held = (await heldLinks(library, [url])).get(url);
      if (held && held !== mine?.id)
        return { outcome: 'already_held', skipped: true, detail: `its official copy is held as ${held}` };
    }
    if (mine && !(record && !longEnoughFor(mine.chars, record))) {
      const todo = [
        mine.status === 'processing' ? 'index' : null,
        record && !mine.copies ? 'official copy' : null,
      ].filter(Boolean);
      if (!todo.length) return { outcome: 'already_held', skipped: true, detail: `loaded already as ${mine.id}` };
      if (opts.dry) return { outcome: 'found', detail: `held as ${mine.id}; to finish: ${todo.join(', ')}` };
      const parts: string[] = [];
      if (mine.status === 'processing') {
        const f = await finishSource(mine.id, depsFor(ctx.usage));
        parts.push(`finished (${f.embedded} paragraphs indexed)`);
      }
      if (record && !mine.copies) parts.push(describePdf(await loadOfficial(ctx, record, c.name, mine.id)));
      await buildLinks(mine.id, { library, storage }, { runId: ctx.runId });
      return { outcome: 'finished', sourceIds: [mine.id], detail: parts.join('; ') };
    }
    let scan: EscrRecord | null = null;
    if (record) {
      if (!(await pdfIsScanned((await escr.pdf(record)).bytes))) {
        const t = Date.now();
        const r = await loadOfficial(ctx, record, c.name, null);
        const id = pdfSource(r);
        if (id) await buildLinks(id, { library, storage }, { runId: ctx.runId });
        return { outcome: pdfOutcome(r), sourceIds: id ? [id] : [], detail: `${describePdf(r)} (${secs(t)})` };
      }
      scan = record;
    }
    const t = Date.now();
    const kanoon = kanoonFrom(config, ctx.usage);
    // As long as its official report needs: a shorter document is a headnote filed on its own, or an order.
    const minChars = record ? escrPages(record.path) * MIN_CHARS_PER_OFFICIAL_PAGE : undefined;
    const load = (tid: number) =>
      ingestKanoonJudgment(
        tid,
        { ...depsFor(ctx.usage), kanoon, storage },
        {
          knownName: c.name,
          nameVerified: true,
          minChars,
          // Its own report numbers must include one of the case's: always for a candidate; for a confirmed one
          // whenever it prints any (a shared common word such as "Kumar" once confirmed the wrong case of the day).
          mustCite: { ids: c.ids, supremeCourt: c.supremeCourt, unlessNone: c.confirmed },
        },
      );
    let r;
    let note = '';
    try {
      try {
        r = await load(c.tid);
      } catch (err) {
        if (!(err instanceof IncompleteJudgmentError || err instanceof NotTheCitedCaseError)) throw err;
        // A copy of this document loaded before these checks existed is set aside (retired, not deleted).
        await library.query("update sources set status = 'retired' where url = $1 and status <> 'retired'", [
          kanoonUrl(c.tid),
        ]);
        // The judgment may be another Kanoon document of the same name and date: look once more, without this one.
        const again = await findCitedCase(
          { name: c.name, year: record ? Number(record.year) : null, ids: c.ids, supremeCourt: c.supremeCourt },
          { kanoon, escr },
          [c.tid],
        );
        if (again.outcome !== 'confirmed' || !again.hit) {
          // Kanoon holds no full copy: the official scan becomes the text (reading errors, so held for the editor:
          // the library's rule when a scan is the only copy), rather than no judgment or half of one.
          if (record && err instanceof IncompleteJudgmentError) {
            const o = await loadOfficial(ctx, record, c.name, null);
            const id = pdfSource(o);
            if (id) await buildLinks(id, { library, storage }, { runId: ctx.runId });
            return {
              outcome: pdfOutcome(o),
              sourceIds: id ? [id] : [],
              detail: `${err.message} No full copy on Kanoon; loaded the official report instead: ${describePdf(o)}`,
            };
          }
          const outcome = err instanceof IncompleteJudgmentError ? 'kanoon_incomplete' : 'not_the_case';
          return { outcome, skipped: true, detail: `${err.message} No other copy found on Kanoon.` };
        }
        note = `; document ${c.tid} was not it (${err instanceof IncompleteJudgmentError ? 'too short' : 'other report numbers'}), so ${again.hit.tid} was found and loaded`;
        r = await load(again.hit.tid);
      }
    } catch (err) {
      if (err instanceof AlreadyHeldError)
        return { outcome: 'already_held', skipped: true, detail: `already in the library as ${err.sourceId}` };
      if (err instanceof NotTheCitedCaseError) return { outcome: 'not_the_case', skipped: true, detail: err.message };
      if (err instanceof IncompleteJudgmentError)
        return { outcome: 'kanoon_incomplete', skipped: true, detail: err.message };
      throw err;
    }
    let detail = `${r.caseName}, ${r.paragraphs} paragraphs (${secs(t)})${note}`;
    if (scan) detail += `; ${describePdf(await loadOfficial(ctx, scan, r.caseName, r.sourceId))}`;
    await buildLinks(r.sourceId, { library, storage }, { runId: ctx.runId });
    return { outcome: 'loaded', sourceIds: [r.sourceId], detail };
  }

  async function packCase(c: z.infer<typeof PackCase>, ctx: ItemContext): Promise<ItemResult> {
    const titles = (
      await library.query<{ title: string }>(
        "select title from sources where type = 'judgment' and status <> 'retired'",
      )
    ).rows;
    if (
      titles.some(
        (h) =>
          (c.titleWords?.length
            ? c.titleWords.every((w) => h.title.toLowerCase().includes(w.toLowerCase()))
            : caseMatches(c.name, h.title)) && !/\b(?:and|&)$/i.test(h.title.trim()),
      )
    )
      return { outcome: 'already_held', skipped: true, detail: 'already in the library' };
    // The official report first (HLD D25). A typeset copy is loaded as it is; a scan has reading errors, so the
    // Kanoon text is preferred and the scan kept beside it (or, when Kanoon lacks the case, the scan is loaded).
    const caseName = c.name.replace(/\s+vs\.?\s+/i, ' v. ').trim();
    const record =
      c.court === 'SC' && c.year
        ? pickEscrRecord(c.name, await escr.candidates(c.year), { year: c.year, titleWords: c.titleWords })
        : null;
    let scan: EscrRecord | null = null;
    if (record) {
      if (opts.dry)
        return {
          outcome: 'found',
          detail: `official ${record.citation ?? ''} ${record.neutralCitation ?? ''} — ${record.title}`,
        };
      if (!(await pdfIsScanned((await escr.pdf(record)).bytes))) {
        const t = Date.now();
        const r = await loadOfficial(ctx, record, caseName, null);
        return { outcome: pdfOutcome(r), sourceIds: [pdfSource(r)], detail: `${describePdf(r)} (${secs(t)})` };
      }
      scan = record;
    }
    const kanoon = kanoonFrom(config, ctx.usage);
    const q = c.titleWords?.length ? `title: ${c.titleWords.join(' ')}` : titleQuery(c.name);
    const doctypes = c.court === 'SC' ? 'supremecourt' : 'judgments';
    const pick = (h: Awaited<ReturnType<typeof kanoon.search>>) =>
      pickCaseHit(c.name, h, { year: c.year, court: c.court === 'SC' ? 'SC' : null, titleWords: c.titleWords });
    let hits = await kanoon.search(q, { doctypes });
    let hit = pick(hits);
    // Kanoon's title index misses some cases ("Vidya Devi"): try the same words as a full-text search.
    if (!hit) {
      hits = await kanoon.search(q.replace(/^title:\s*/, ''), { doctypes });
      hit = pick(hits);
    }
    if (!hit && scan) {
      const r = await loadOfficial(ctx, scan, caseName, null);
      return { outcome: pdfOutcome(r), sourceIds: [pdfSource(r)], detail: `not on Kanoon; ${describePdf(r)}` };
    }
    if (!hit)
      return {
        outcome: 'not_found',
        detail: `NOT FOUND in the official report or on Kanoon (${q}; ${hits.length} hits: ${hits
          .slice(0, 3)
          .map((h) => h.title)
          .join(' | ')})`,
      };
    const yearOff = c.year && !hit.publishdate?.startsWith(String(c.year)) ? ` — YEAR ${hit.publishdate}` : '';
    if (opts.dry) return { outcome: 'found', detail: `${hit.tid} ${hit.title}${yearOff}` };
    const t = Date.now();
    let r;
    try {
      r = await ingestKanoonJudgment(
        hit.tid,
        { ...depsFor(ctx.usage), kanoon, storage },
        { knownName: c.name, nameVerified: !c.titleWords?.length },
      );
    } catch (err) {
      if (err instanceof AlreadyHeldError)
        return { outcome: 'already_held', skipped: true, detail: `already in the library as ${err.sourceId}` };
      throw err;
    }
    let detail = `${r.caseName}, ${r.paragraphs} paragraphs${yearOff} (${secs(t)})`;
    if (scan) detail += `; ${describePdf(await loadOfficial(ctx, scan, r.caseName, r.sourceId))}`;
    return { outcome: 'loaded', sourceIds: [r.sourceId], detail };
  }

  return adapters;
}
