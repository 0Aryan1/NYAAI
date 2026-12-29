/**
 * Development CLI: load one statute into the shared library and run ingestion stages 1–4 inline.
 *   pnpm ingest:source --file ~/Downloads/A1872-09.pdf --type act --act "Indian Contract Act" --year 1872 --origin india_code
 *   pnpm ingest:source --url https://... --type constitution --act "Constitution of India" --origin india_code
 * Uses DATABASE_URL_LIBRARY (nyaai_library), exactly like the worker.
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { createPool } from '@nyaai/db';
import { loadConfig } from '../src/config.ts';
import { noUsage } from '../src/services/usage/index.ts';
import { runLoad } from '../src/services/ingest/runs.ts';
import { loadAdapters } from './load-adapters.ts';

const { values: a } = parseArgs({
  options: {
    url: { type: 'string' },
    file: { type: 'string' },
    type: { type: 'string', default: 'act' },
    act: { type: 'string' },
    year: { type: 'string' },
    title: { type: 'string' },
    origin: { type: 'string', default: 'india_code' },
  },
});

const config = loadConfig();
if (config.NODE_ENV !== 'development') throw new Error('ingest:source is a development tool.');
if (!a.act || (!a.url && !a.file)) {
  console.error(
    'Usage: pnpm ingest:source (--url <https> | --file <path>) --act "<Act name>" [--year 1872] [--type act|constitution] [--origin india_code]',
  );
  process.exit(1);
}
const url = a.file
  ? pathToFileURL(
      path.resolve(process.env.INIT_CWD ?? process.cwd(), a.file.replace(/^~(?=\/)/, process.env.HOME ?? '~')),
    ).href
  : a.url!;
const library = createPool(config.DATABASE_URL_LIBRARY!, 2);

try {
  const title = a.title ?? (a.year ? `${a.act}, ${a.year}` : a.act);
  const existing = (
    await library.query<{ id: string }>(
      'select id from sources where url = $1 and origin = $2 order by created_at desc limit 1',
      [url, a.origin],
    )
  ).rows[0];
  const sourceId =
    existing?.id ??
    (
      await library.query<{ id: string }>(
        `insert into sources (college_id, visibility, type, origin, title, act_name, act_year, url, content_hash)
         values ((select id from colleges where is_global), 'shared', $1, $2, $3, $4, $5, $6, 'pending:' || gen_random_uuid())
         returning id`,
        [a.type, a.origin, title, a.act, a.year ? Number(a.year) : null, url],
      )
    ).rows[0]!.id;
  // Recorded in the logbook (step 12) like every load; `pnpm library runs --retry <run>` loads it again.
  const adapter = loadAdapters(config, { library, progress: (s) => console.log(`  ${s}…`) }).statute_file!;
  const run = await runLoad(
    library,
    {
      adapter: 'statute_file',
      version: adapter.version,
      args: { url, act: a.act, year: a.year ?? null, type: a.type, origin: a.origin },
    },
    [{ key: `source:${sourceId}`, input: { sourceId } }],
    adapter.handler,
    { usage: noUsage, log: (l) => console.log(l) },
  );
  console.log(
    JSON.stringify(
      { sourceId, run: run.runId, status: run.status, ...run.counts.outcomes, seconds: run.seconds },
      null,
      2,
    ),
  );
  if (run.errors.length) {
    console.error(run.errors[0]!.message);
    process.exitCode = 1;
  }
} finally {
  await library.end();
}
