/**
 * Copies the shared library from this machine (the repo .env: database and file storage) to a hosted one (the pilot:
 * Neon and S3), so the pilot starts with the Acts, judgments, topics and checks already made here, without paying to
 * label and embed them again. Never copies a teacher's data: no users, lectures, notes, research or library gaps.
 *
 *   pnpm library:copy --to-env /path/to/pilot.env [--dry]
 *
 * The target file is an env file with the target's DATABASE_URL_MIGRATE (the nyaai_owner role, after `pnpm db:roles`
 * and `pnpm db:migrate` there) and its S3_* settings. Both sides connect as nyaai_owner, whose policies (owner_all)
 * see and write every row. Copies, in an order that keeps every reference whole:
 *  - the shared library's topics (parents first), sources (Acts, judgments, the Constitution; "maybe the same as"
 *    links set at the end), their official copies and their passages (parents first, embeddings included);
 *  - topic links, case statuses (followed, overruled…), old-to-new law mappings, and the library editor's open and
 *    done checks on those sources (who was assigned is dropped: those people live here only);
 *  - the stored originals (PDFs, Kanoon files) the sources and copies point at.
 * Rows keep their ids; the shared college is the target's own (made if missing). Run it again at any time: rows and
 * files already there are skipped, so it only adds what is new. --dry counts what would be copied and writes nothing.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, parseEnv } from 'node:util';
import pg from 'pg';
import { createStorage, type Storage } from '../src/services/storage/index.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
try {
  process.loadEnvFile(path.resolve(here, '../../../.env'));
} catch {
  /* env may come from the shell instead */
}

const { values } = parseArgs({ options: { 'to-env': { type: 'string' }, dry: { type: 'boolean', default: false } } });
const dry = values.dry!;
if (!values['to-env']) {
  console.error('usage: pnpm library:copy --to-env <target env file> [--dry]');
  process.exit(1);
}
const target = parseEnv(fs.readFileSync(values['to-env'], 'utf8')) as Record<string, string | undefined>;
const need = (env: Record<string, string | undefined>, key: string, side: string): string => {
  const v = env[key]?.trim();
  if (!v) throw new Error(`${key} is not set for the ${side}`);
  return v;
};

const storageOf = (env: Record<string, string | undefined>, side: string): Storage =>
  createStorage({
    endpoint: env.S3_ENDPOINT?.trim() || undefined,
    region: env.S3_REGION?.trim() || 'auto',
    bucket: need(env, 'S3_BUCKET', side),
    accessKeyId: need(env, 'S3_ACCESS_KEY_ID', side),
    secretAccessKey: need(env, 'S3_SECRET_ACCESS_KEY', side),
    timeoutMs: 120_000,
  });

const fromUrl = need(process.env, 'DATABASE_URL_MIGRATE', 'source (.env)');
const toUrl = need(target, 'DATABASE_URL_MIGRATE', 'target');
if (fromUrl === toUrl) throw new Error('the target database is this machine’s own; point --to-env at the pilot');

/** One table: the rows to read (a FROM expression and filter over the source) and the rows the target accepts. */
interface Table {
  name: string;
  /** FROM expression on the source, aliased t; may add a depth column to order parents before children. */
  from?: string;
  where: string;
  order: string;
  /** Columns written as null (a link set afterwards, or a person who exists only here). */
  nullCols?: string[];
  /** Target-side filter on the incoming row x: its references must already be there. */
  keepIf?: string;
}

const G = 't.college_id = $1'; // the source's shared college
const depthOf = (table: string) => `(with recursive d(id, depth) as (
    select id, 0 from ${table} where parent_id is null
    union all select c.id, d.depth + 1 from ${table} c join d on c.parent_id = d.id
  ) select ${table}.*, d.depth from ${table} join d using (id))`;

const tables: Table[] = [
  { name: 'legal_concepts', from: depthOf('legal_concepts'), where: G, order: 't.depth, t.id' },
  // load_run_id: loads are this machine's history, not the pilot's.
  { name: 'sources', where: G, order: 't.id', nullCols: ['maybe_same_as', 'owner_id', 'load_run_id'] },
  {
    name: 'source_copies',
    where: `${G} and exists (select 1 from sources s where s.id = t.source_id and s.college_id = $1)`,
    order: 't.id',
    nullCols: ['load_run_id'],
    keepIf: 'exists (select 1 from sources s where s.id = x.source_id)',
  },
  {
    name: 'chunks',
    from: depthOf('chunks'),
    where: G,
    order: 't.depth, t.id',
    nullCols: ['owner_id'],
    keepIf: 'exists (select 1 from sources s where s.id = x.source_id)',
  },
  {
    name: 'source_identifiers',
    where: `${G} and exists (select 1 from sources s where s.id = t.source_id and s.college_id = $1)`,
    order: 't.id',
    keepIf: 'exists (select 1 from sources s where s.id = x.source_id)',
  },
  {
    name: 'source_links',
    where: `${G} and exists (select 1 from sources s where s.id = t.from_source and s.college_id = $1)`,
    order: 't.id',
    keepIf: 'exists (select 1 from sources s where s.id = x.from_source)',
  },
  {
    // The duplicate check's pairs and the editor's answers (0026), so the pilot is not asked again. decided_by is a
    // local person.
    name: 'duplicate_pairs',
    where: G,
    order: 't.id',
    nullCols: ['decided_by'],
    keepIf: `exists (select 1 from sources s where s.id = x.keep_id)
        and exists (select 1 from sources s where s.id = x.other_id)`,
  },
  {
    name: 'concept_links',
    where: `exists (select 1 from legal_concepts c where c.id = t.concept_id and c.college_id = $1)
        and exists (select 1 from sources s where s.id = t.source_id and s.college_id = $1)`,
    order: 't.concept_id, t.source_id, t.kind, t.chunk_id',
    keepIf: `exists (select 1 from legal_concepts c where c.id = x.concept_id)
        and exists (select 1 from sources s where s.id = x.source_id)`,
  },
  {
    name: 'case_treatments',
    where: `exists (select 1 from sources s where s.id = t.cited_source_id and s.college_id = $1)
        and (t.citing_source_id is null
             or exists (select 1 from sources s where s.id = t.citing_source_id and s.college_id = $1))`,
    order: 't.id',
    keepIf: `exists (select 1 from sources s where s.id = x.cited_source_id)
        and (x.citing_source_id is null or exists (select 1 from sources s where s.id = x.citing_source_id))`,
  },
  { name: 'law_mappings', where: 'true', order: 't.id' },
  {
    name: 'law_mapping_items',
    where: 'true',
    order: 't.mapping_id, t.side, t.section',
    keepIf: 'exists (select 1 from law_mappings m where m.id = x.mapping_id)',
  },
  {
    name: 'review_queue',
    where: `${G} and t.kind in ('provisional_source', 'role_sample')
        and exists (select 1 from sources s where s.id = t.ref_id and s.college_id = $1)`,
    order: 't.id',
    nullCols: ['assignee_id'],
    keepIf: 'exists (select 1 from sources s where s.id = x.ref_id)',
  },
];

const PAGE = 200;
const q = pg.escapeIdentifier;

async function columns(db: pg.Client, table: string): Promise<string[]> {
  const r = await db.query<{ c: string }>(
    `select column_name as c from information_schema.columns
      where table_schema = 'public' and table_name = $1 and is_generated = 'NEVER' order by ordinal_position`,
    [table],
  );
  return r.rows.map((x) => x.c);
}

async function copyTable(
  from: pg.Client,
  to: pg.Client,
  t: Table,
  fromCollege: string,
  toCollege: string,
): Promise<{ read: number; added: number }> {
  const cols = await columns(from, t.name);
  const targetCols = new Set(await columns(to, t.name));
  const missing = cols.filter((c) => !targetCols.has(c));
  if (missing.length) throw new Error(`${t.name}: the target lacks ${missing.join(', ')}; migrate it first`);
  const pick = cols
    .map((c) =>
      c === 'college_id'
        ? `${pg.escapeLiteral(toCollege)}::uuid as college_id`
        : t.nullCols?.includes(c)
          ? `null as ${q(c)}`
          : `t.${q(c)}`,
    )
    .join(', ');
  const list = cols.map(q).join(', ');
  let read = 0;
  let added = 0;
  for (let offset = 0; ; offset += PAGE) {
    // Postgres writes the JSON itself, so dates, vectors and arrays keep their exact text form.
    const page = await from.query<{ rows: string; n: number }>(
      `select coalesce(json_agg(p), '[]')::text as rows, count(*)::int as n from (
         select ${pick} from ${t.from ?? t.name} t where ${t.where} order by ${t.order} limit ${PAGE} offset ${offset}
       ) p`,
      t.where.includes('$1') ? [fromCollege] : [],
    );
    const { rows, n } = page.rows[0]!;
    if (!n) break;
    read += n;
    if (!dry) {
      const res = await to.query(
        `insert into ${q(t.name)} (${list})
         select ${list} from json_populate_recordset(null::${q(t.name)}, $1::json) x
          where ${t.keepIf ?? 'true'}
         on conflict do nothing`,
        [rows],
      );
      added += res.rowCount ?? 0;
    }
    if (n < PAGE) break;
  }
  return { read, added };
}

const typeOf = (key: string): string =>
  ({ pdf: 'application/pdf', json: 'application/json', html: 'text/html', htm: 'text/html', txt: 'text/plain' })[
    key.split('.').pop()?.toLowerCase() ?? ''
  ] ?? 'application/octet-stream';

const fromDb = new pg.Client({ connectionString: fromUrl });
const toDb = new pg.Client({ connectionString: toUrl });
await fromDb.connect();
await toDb.connect();
try {
  for (const [db, side] of [
    [fromDb, 'source'],
    [toDb, 'target'],
  ] as const) {
    const me = (await db.query<{ u: string }>('select current_user as u')).rows[0]!.u;
    if (me !== 'nyaai_owner') throw new Error(`the ${side} connects as ${me}; use nyaai_owner (DATABASE_URL_MIGRATE)`);
  }
  const last = async (db: pg.Client) =>
    (await db.query<{ m: string | null }>('select max(name) as m from schema_migrations')).rows[0]!.m;
  const [fromLast, toLast] = [await last(fromDb), await last(toDb)];
  if (fromLast !== toLast)
    throw new Error(`the target's schema is at ${toLast ?? 'nothing'}, this one at ${fromLast}; migrate both first`);

  const fromCollege = (await fromDb.query<{ id: string }>('select id from colleges where is_global')).rows[0]?.id;
  if (!fromCollege) throw new Error('this database has no shared library college');
  if (!dry)
    await toDb.query(
      "insert into colleges (name, slug, is_global) values ('Shared library', 'global', true) on conflict do nothing",
    );
  const toCollege =
    (await toDb.query<{ id: string }>('select id from colleges where is_global')).rows[0]?.id ?? fromCollege;

  console.log(dry ? 'dry run: counting only' : 'copying the shared library');
  for (const t of tables) {
    const { read, added } = await copyTable(fromDb, toDb, t, fromCollege, toCollege);
    console.log(`  ${t.name.padEnd(18)} ${String(read).padStart(6)} read${dry ? '' : `, ${added} added`}`);
  }

  if (!dry) {
    const links = await fromDb.query<{ id: string; same: string }>(
      'select id, maybe_same_as as same from sources where college_id = $1 and maybe_same_as is not null',
      [fromCollege],
    );
    for (const l of links.rows)
      await toDb.query(
        `update sources set maybe_same_as = $2
          where id = $1 and maybe_same_as is null and exists (select 1 from sources s where s.id = $2)`,
        [l.id, l.same],
      );
  }

  const keys = (
    await fromDb.query<{ k: string }>(
      `select storage_key as k from sources where college_id = $1 and storage_key is not null
        union select c.storage_key from source_copies c
         join sources s on s.id = c.source_id and s.college_id = $1 where c.storage_key is not null`,
      [fromCollege],
    )
  ).rows.map((r) => r.k);
  if (dry) {
    console.log(`  files              ${String(keys.length).padStart(6)} to check`);
  } else {
    const src = storageOf(process.env, 'source (.env)');
    const dst = storageOf(target, 'target');
    let copied = 0;
    let lost = 0;
    let next = 0;
    const worker = async () => {
      while (next < keys.length) {
        const key = keys[next++]!;
        if (await dst.exists(key)) continue;
        if (!(await src.exists(key))) {
          lost++;
          console.warn(`  missing here, skipped: ${key}`);
          continue;
        }
        await dst.put(key, await src.get(key), typeOf(key));
        copied++;
      }
    };
    await Promise.all(Array.from({ length: 4 }, worker));
    console.log(`  files              ${String(keys.length).padStart(6)} read, ${copied} copied, ${lost} missing`);
  }
  console.log('done');
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
} finally {
  await Promise.all([fromDb.end(), toDb.end()]);
}
