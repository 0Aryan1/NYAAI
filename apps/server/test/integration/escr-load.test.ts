/**
 * The eSCR loader (library plan step 13) against the real database, with a made-up report PDF and catalogue (nothing
 * fetched, nothing billed: fake AI). The citation and date the PDF prints on its first page are checked against the
 * catalogue: a disagreement is kept in metadata_checks, the PDF's value is used, and the judgment waits for the editor
 * ("not yet reviewed") until she approves it, which confirms the value. A judgment already held is skipped. Without
 * --finish a judgment stops after stage 4 ("processing"); with it, an agreeing one goes live.
 */
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import PDFDocument from 'pdfkit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { escrTitle, type EscrRecord } from '@nyaai/legal';
import { withTenant } from '@nyaai/db';
import { parseConfig } from '../../src/config.ts';
import type { Escr } from '../../src/services/escr/index.ts';
import type { Storage } from '../../src/services/storage/index.ts';
import { finishSource } from '../../src/services/ingest/finish.ts';
import { runLoad } from '../../src/services/ingest/runs.ts';
import { approveJudgment } from '../../src/services/review/index.ts';
import { createFakeVoyage } from '../../src/services/voyage/fake.ts';
import { loadAdapters } from '../../scripts/load-adapters.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
try {
  process.loadEnvFile(path.resolve(here, '../../../../.env'));
} catch {
  /* CI passes env directly */
}
const urls = {
  owner: process.env.DATABASE_URL_MIGRATE,
  library: process.env.DATABASE_URL_LIBRARY,
  app: process.env.DATABASE_URL,
};

async function reachable(): Promise<boolean> {
  if (!urls.owner || !urls.library || !urls.app) return false;
  const c = new pg.Client({ connectionString: urls.owner, connectionTimeoutMillis: 1500 });
  try {
    await c.connect();
    return (await c.query("select to_regclass('public.metadata_checks') is not null as ok")).rows[0]?.ok === true;
  } catch {
    return false;
  } finally {
    await c.end().catch(() => {});
  }
}
const dbReady = await reachable();

/** A one-page report laid out like e-SCR's: citations, parties, case number, date, Bench, headnote, judgment. */
async function reportPdf(head: string, parties: [string, string], date: string): Promise<Uint8Array> {
  const doc = new PDFDocument({ size: 'A4', margin: 72 });
  const parts: Buffer[] = [];
  doc.on('data', (b: Buffer) => parts.push(b));
  const done = new Promise<void>((r) => doc.on('end', () => r()));
  doc.font('Times-Roman').fontSize(12);
  for (const l of [
    head,
    parties[0],
    'v.',
    parties[1],
    '(Civil Appeal No. 1 of 2031)',
    date,
    '[Asha Rao* and Vikram Sen, JJ.]',
  ])
    doc.text(l, { align: 'center' });
  doc.fontSize(10).text('Headnotes', { align: 'center' });
  doc.text('Municipal law – power to acquire land – held that the Board had no such power.');
  doc.moveDown().fontSize(11).text('JUDGMENT', { align: 'center' });
  doc.text('Asha Rao, J.');
  for (let i = 1; i <= 3; i++)
    doc.text(
      `${i}. ${parties[0]} challenge the order of ${parties[1]} (paragraph ${i}). ` +
        'The Board relied on its general powers under the municipal statute and the High Court accepted that view. '.repeat(
          3,
        ),
    );
  doc.end();
  await done;
  return new Uint8Array(Buffer.concat(parts));
}

describe.skipIf(!dbReady)('the eSCR loader (integration)', () => {
  let owner: pg.Pool, library: pg.Pool, app: pg.Pool;
  const tag = randomUUID().slice(0, 8);
  const editor = randomUUID();
  let college = '';
  const runs: string[] = [];
  const files = new Map<string, Uint8Array>();
  const stored = new Map<string, Uint8Array>();
  const storage: Storage = {
    put: async (k, b) => void stored.set(k, b),
    get: async (k) => stored.get(k)!,
    exists: async (k) => stored.has(k),
    list: async (p) => [...stored.keys()].filter((k) => k.startsWith(p)),
    delete: async (k) => void stored.delete(k),
  };
  const escr: Escr = {
    catalog: async () => [],
    candidates: async () => [],
    url: (r) => `https://escr.test/${tag}/${r.path}_EN.pdf`,
    pdf: async (r) => ({ bytes: files.get(r.path)!, url: `https://escr.test/${tag}/${r.path}_EN.pdf` }),
  };
  const record = (path: string, r: Partial<EscrRecord>): EscrRecord => ({
    title: 'X versus Y',
    citation: null,
    neutralCitation: null,
    decidedOn: '2031-05-16',
    path,
    year: '2031',
    judges: null,
    english: true,
    ...r,
  });
  // The catalogue's neutral citation is wrong (an extra digit), as e-SCR's was for 2024 INSC 435.
  const wrong = record(`2031_5_831_840_${tag}`, {
    title: `ALPHA ${tag.toUpperCase()} TRADERS versus BETA MUNICIPAL BOARD`,
    citation: '[2031] 5 S.C.R. 831',
    neutralCitation: '2031 INSC 4354',
  });
  const right = record(`2031_5_841_850_${tag}`, {
    title: `GAMMA ${tag.toUpperCase()} MILLS versus DELTA PORT TRUST`,
    citation: '[2031] 5 S.C.R. 841',
    neutralCitation: '2031 INSC 436',
  });

  beforeAll(async () => {
    owner = new pg.Pool({ connectionString: urls.owner, max: 2 });
    library = new pg.Pool({ connectionString: urls.library, max: 2 });
    app = new pg.Pool({ connectionString: urls.app, max: 2 });
    college = (await owner.query<{ id: string }>('select global_college() as id')).rows[0]!.id;
    // A run stopped before its clean-up leaves its judgments, whose fixed citations would make this run's "already
    // held": every test judgment (its address on escr.test) is removed first.
    await owner.query(
      "delete from review_queue where ref_id in (select id from sources where url like 'https://escr.test/%')",
    );
    await owner.query("delete from sources where url like 'https://escr.test/%'");
    await owner.query(
      "insert into users (id, college_id, email, name, role) values ($1, global_college(), $2, 'eSCR test editor', 'library_editor')",
      [editor, `escr-${tag}@escr.test`],
    );
    files.set(
      wrong.path,
      await reportPdf(
        '[2031] 5 S.C.R. 831 : 2031 INSC 435',
        [`Alpha ${tag} Traders`, 'Beta Municipal Board'],
        '16 May 2031',
      ),
    );
    files.set(
      right.path,
      await reportPdf('[2031] 5 S.C.R. 841 : 2031 INSC 436', [`Gamma ${tag} Mills`, 'Delta Port Trust'], '16 May 2031'),
    );
  });

  afterAll(async () => {
    if (!owner) return;
    // Review items point at their source without a foreign key: remove them with it.
    await owner.query('delete from review_queue where ref_id in (select id from sources where url like $1)', [
      `https://escr.test/${tag}/%`,
    ]);
    await owner.query('delete from sources where url like $1', [`https://escr.test/${tag}/%`]);
    if (runs.length) await owner.query('delete from ingest_runs where id = any($1::uuid[])', [runs]);
    await owner.query('delete from users where id = $1', [editor]);
    await Promise.all([owner.end(), library.end(), app.end()]);
  });

  // Fake AI and no keys: nothing can be billed; storage and the mirror are the stand-ins above.
  const config = parseConfig({
    NODE_ENV: 'test',
    DATABASE_URL: 'postgres://u:p@localhost:1/x',
    REDIS_URL: 'redis://localhost:1',
    S3_BUCKET: 'b',
    S3_ACCESS_KEY_ID: 'k',
    S3_SECRET_ACCESS_KEY: 's',
    SESSION_SECRET: 'a'.repeat(32),
    CSRF_SECRET: 'b'.repeat(32),
    E2E_FAKE_AI: 'true',
  });
  const adapters = () => loadAdapters(config, { library, storage, escr }, {}).escr!;
  const run = async (items: { record: EscrRecord; finish?: boolean }[]) => {
    const a = adapters();
    const s = await runLoad(
      library,
      { adapter: 'escr', version: a.version, args: { test: tag } },
      items.map((i) => ({ key: `escr:${i.record.path}`, input: i })),
      a.handler,
      { usage: async () => {} },
    );
    runs.push(s.runId);
    const rows = (
      await library.query<{ key: string; status: string; outcome: string; source_ids: string[] | null }>(
        'select key, status, outcome, source_ids from ingest_run_items where run_id = $1 order by seq',
        [s.runId],
      )
    ).rows;
    return { s, rows };
  };

  it("uses the PDF's citation where the catalogue is wrong, keeps the disagreement, and holds the judgment back", async () => {
    const { s, rows } = await run([{ record: wrong }]);
    expect(s.status).toBe('done');
    expect(rows[0]).toMatchObject({ status: 'done', outcome: 'citation_mismatch' });
    const id = rows[0]!.source_ids![0]!;
    const src = (
      await library.query<{ title: string; citation: string; status: string; decided: string }>(
        "select title, citation, status, to_char(decided_on, 'YYYY-MM-DD') as decided from sources where id = $1",
        [id],
      )
    ).rows[0]!;
    // Stopped after stage 4 (free): not searched until finished.
    expect(src).toMatchObject({
      title: escrTitle(wrong.title),
      citation: '[2031] 5 S.C.R. 831; 2031 INSC 435',
      status: 'processing',
      decided: '2031-05-16',
    });
    expect(
      (
        await library.query(
          'select field, catalogue, document, used, verdict from metadata_checks where source_id = $1',
          [id],
        )
      ).rows,
    ).toEqual([
      {
        field: 'neutral_citation',
        catalogue: '2031 INSC 4354',
        document: '2031 INSC 435',
        used: 'document',
        verdict: 'open',
      },
    ]);

    // Finished later (`finish --all --no-label`): official, but the open check keeps it "not yet reviewed".
    const done = await finishSource(id, {
      library,
      voyage: createFakeVoyage(),
      gateway: null,
      usage: async () => {},
      embedModel: 'fake',
    });
    expect(done.status).toBe('provisional');
    expect(
      (
        await library.query("select normalized from source_identifiers where source_id = $1 and scheme = 'neutral'", [
          id,
        ])
      ).rows,
    ).toEqual([{ normalized: '2031-insc-435' }]);

    // The editor approves it: the value used is confirmed, by her.
    await withTenant(app, { userId: editor, collegeId: college, role: 'library_editor' }, (c) =>
      approveJudgment(c, id),
    );
    expect((await library.query('select status from sources where id = $1', [id])).rows[0].status).toBe('live');
    expect(
      (await library.query('select verdict, decided_by from metadata_checks where source_id = $1', [id])).rows,
    ).toEqual([{ verdict: 'confirmed', decided_by: editor }]);

    // Loaded again: already held, nothing written.
    const again = await run([{ record: wrong }]);
    expect(again.rows[0]).toMatchObject({ status: 'skipped', outcome: 'already_held' });
  });

  it('loads and finishes a judgment whose catalogue agrees (--finish): live, nothing for the editor', async () => {
    const { rows } = await run([{ record: right, finish: true }]);
    expect(rows[0]).toMatchObject({ status: 'done', outcome: 'loaded' });
    const id = rows[0]!.source_ids![0]!;
    expect(
      (
        await library.query<{ status: string; citation: string }>(
          'select status, citation from sources where id = $1',
          [id],
        )
      ).rows[0],
    ).toEqual({ status: 'live', citation: '[2031] 5 S.C.R. 841; 2031 INSC 436' });
    expect(
      (await library.query('select count(*)::int n from metadata_checks where source_id = $1', [id])).rows[0].n,
    ).toBe(0);
    // Not a single paragraph was sent to the labeller online: "not sure" ones wait for the batch.
    expect(
      (
        await library.query(
          "select count(*)::int n from chunks where source_id = $1 and kind <> 'headnote' and para_role is null",
          [id],
        )
      ).rows[0].n,
    ).toBe(0);
  });

  it('resplit --no-label: a changed paragraph is written again from the stored PDF, nothing is spent', async () => {
    const id = (
      await library.query<{ id: string }>('select id from sources where url like $1 and title ilike $2', [
        `https://escr.test/${tag}/%`,
        '%Gamma%',
      ])
    ).rows[0]!.id;
    const para = (
      await owner.query<{ id: string; text: string }>(
        "select id, text from chunks where source_id = $1 and kind <> 'headnote' order by seq limit 1",
        [id],
      )
    ).rows[0]!;
    // As if an older reader had left a running head in the paragraph.
    await owner.query('update chunks set text = $2 where id = $1', [para.id, `${para.text} 84 [2031] 5 S.C.R.`]);
    const a = loadAdapters(config, { library, storage, escr }, {}).resplit!;
    const s = await runLoad(
      library,
      { adapter: 'resplit', version: a.version, args: { test: tag, noLabel: true } },
      [{ key: `source:${id}`, input: { sourceId: id, noLabel: true } }],
      a.handler,
      { usage: async () => {} },
    );
    runs.push(s.runId);
    expect(s).toMatchObject({ status: 'done', counts: { done: 1, failed: 0 }, costMicroUsd: 0 });
    const after = (
      await owner.query<{ id: string; text: string }>('select id, text from chunks where id = $1', [para.id])
    ).rows[0];
    expect(after).toEqual({ id: para.id, text: para.text });
    // Run again: nothing to change. The judgment's opinion may still wait for its check (chunks.opinion 'unknown'),
    // which must not count as a change: the reader's own guess (read_opinion) is what is compared.
    await owner.query("update chunks set opinion = 'unknown' where source_id = $1 and opinion is not null", [id]);
    const again = await runLoad(
      library,
      { adapter: 'resplit', version: a.version, args: { test: tag, noLabel: true } },
      [{ key: `source:${id}`, input: { sourceId: id, noLabel: true } }],
      a.handler,
      { usage: async () => {} },
    );
    runs.push(again.runId);
    expect(again.counts).toMatchObject({ done: 0, skipped: 1 });
  });
});
