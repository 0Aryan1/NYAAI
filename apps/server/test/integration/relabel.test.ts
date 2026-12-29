/**
 * Asking the labeller again about "not sure" paragraphs (`relabelSource`, `pnpm library relabel`), as the library
 * role, with a stand-in labeller: only 'unknown' paragraphs are asked, status and embeddings stay, and a judgment
 * whose labels the editor checked is left alone. And finishing a judgment when the labeller fails: its paragraphs are
 * "not sure" and it is still finished, never left in "processing". Creates its own shared judgments and removes them.
 */
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Gateway } from '../../src/services/llm-gateway/index.ts';
import { finishSource, relabelSource } from '../../src/services/ingest/finish.ts';
import { noUsage } from '../../src/services/usage/index.ts';
import { fakeVoyage, sharedLibraryId } from '../helpers.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
try {
  process.loadEnvFile(path.resolve(here, '../../../../.env'));
} catch {
  /* CI passes env directly */
}

async function stackUp(): Promise<boolean> {
  if (!process.env.DATABASE_URL_MIGRATE || !process.env.DATABASE_URL_LIBRARY) return false;
  const c = new pg.Client({ connectionString: process.env.DATABASE_URL_MIGRATE, connectionTimeoutMillis: 1500 });
  try {
    await c.connect();
    return (await c.query("select to_regclass('public.chunks') is not null as ok")).rows[0]?.ok === true;
  } catch {
    return false;
  } finally {
    await c.end().catch(() => {});
  }
}
const up = await stackUp();

/** Places every paragraph whose text says "held" as a holding; anything else stays unclear. Records what it was asked. */
function standInLabeller(asked: string[]): Gateway {
  return {
    async run(req) {
      const paras = [...req.task.matchAll(/paragraph id=([0-9a-f-]{36})[^\n]*\n([\s\S]*?)(?=paragraph id=|$)/g)];
      asked.push(...paras.map((m) => m[1]!));
      const labels = paras.map((m) => ({ id: m[1]!, role: /\bheld\b/.test(m[2]!) ? 'holding' : 'unknown' }));
      return { data: req.schema.parse({ labels }), model: 'stand-in', tier: 'light', escalated: false };
    },
  };
}

describe.skipIf(!up)('relabelSource (integration)', () => {
  let owner: pg.Pool, library: pg.Pool;
  const unchecked = randomUUID();
  const checked = randomUUID();
  const tag = unchecked.slice(0, 8);
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    owner = new pg.Pool({ connectionString: process.env.DATABASE_URL_MIGRATE, max: 2 });
    library = new pg.Pool({ connectionString: process.env.DATABASE_URL_LIBRARY, max: 2 });
    const globalId = await sharedLibraryId(owner);
    for (const [id, sampled] of [
      [unchecked, false],
      [checked, true],
    ] as const) {
      await owner.query(
        `insert into sources (id, college_id, visibility, type, origin, title, court, court_level, decided_on, content_hash, status, roles_sampled)
         values ($1, $2, 'shared', 'judgment', 'indian_kanoon', $3, 'Supreme Court of India', 'supreme_court', '1978-01-25', $4, 'live', $5)`,
        [id, globalId, `Relabel Test v. Union ${tag} ${sampled}`, `relabel-${id}`, sampled],
      );
      const paras: [string, string, string][] = [
        ['facts', 'paragraph', 'The petitioner was issued a passport.'],
        ['unknown', 'paragraph', 'We held that the procedure must be fair, just and reasonable.'],
        ['unknown', 'paragraph', 'Counsel for both sides were heard at length.'],
        ['unknown', 'headnote', 'Headnote: we held the order void.'],
      ];
      for (let i = 0; i < paras.length; i++) {
        const [role, kind, text] = paras[i]!;
        const r = await owner.query<{ id: string }>(
          `insert into chunks (college_id, visibility, source_id, source_type, status, seq, kind, para_no, para_no_source,
                               opinion, para_role, court, court_level, decided_on, header, text, content_hash)
           values ($1, 'shared', $2, 'judgment', 'live', $3, $4, $5, 'court', 'majority', $6, 'Supreme Court of India',
                   'supreme_court', '1978-01-25', $7, $8, $9) returning id`,
          [globalId, id, i + 1, kind, String(i + 1), role, `Relabel Test › para ${i + 1}`, text, `rl-${id}-${i}`],
        );
        ids[`${sampled ? 'c' : 'u'}${i}`] = r.rows[0]!.id;
      }
    }
  });

  afterAll(async () => {
    if (!owner) return;
    await owner.query('delete from sources where id = any($1)', [[unchecked, checked]]);
    await Promise.all([owner.end(), library.end()]);
  });

  const roles = async (source: string) =>
    (
      await owner.query<{ seq: number; para_role: string; status: string }>(
        'select seq, para_role, status from chunks where source_id = $1 order by seq',
        [source],
      )
    ).rows;

  it('asks only about "not sure" paragraphs and changes nothing else', async () => {
    const asked: string[] = [];
    const r = await relabelSource(unchecked, { library, gateway: standInLabeller(asked), usage: noUsage });
    expect(r).toEqual({ kind: 'relabelled', asked: 2, placed: 1 });
    // Not the labelled paragraph, not the headnote.
    expect(asked.sort()).toEqual([ids.u1, ids.u2].sort());
    const after = await roles(unchecked);
    expect(after.map((c) => c.para_role)).toEqual(['facts', 'holding', 'unknown', 'unknown']);
    expect(after.every((c) => c.status === 'live')).toBe(true);
    const src = await owner.query<{ status: string }>('select status from sources where id = $1', [unchecked]);
    expect(src.rows[0]!.status).toBe('live');
  });

  it('needs the labeller to agree before a paragraph the rules guessed is the holding (two keys)', async () => {
    const two = randomUUID();
    const globalId = await sharedLibraryId(owner);
    try {
      await owner.query(
        `insert into sources (id, college_id, visibility, type, origin, title, court, court_level, decided_on, content_hash, status)
         values ($1, $2, 'shared', 'judgment', 'indian_kanoon', $3, 'Supreme Court of India', 'supreme_court', '1978-01-25', $4, 'live')`,
        [two, globalId, `Two Keys v. Union ${tag}`, `rl-two-${two}`],
      );
      // The stand-in labeller says "holding" only where the text says "held".
      for (const [i, text, rule] of [
        [1, 'We held that the order is void.', 'holding'],
        [2, 'We hold, accordingly, that the clause stands.', 'holding'],
        [3, 'It was held below that the suit failed.', null],
      ] as const)
        await owner.query(
          `insert into chunks (college_id, visibility, source_id, source_type, status, seq, kind, para_no, para_no_source,
                               opinion, para_role, rule_role, court, court_level, decided_on, header, text, content_hash)
           values ($1, 'shared', $2, 'judgment', 'live', $3, 'paragraph', $7, 'court', 'majority', 'unknown', $4,
                   'Supreme Court of India', 'supreme_court', '1978-01-25', 'Two Keys', $5, $6)`,
          [globalId, two, i, rule, text, `rl-two-${two}-${i}`, String(i)],
        );
      const r = await relabelSource(two, { library, gateway: standInLabeller([]), usage: noUsage });
      // 1: both keys say holding. 2: the rules guessed holding, the labeller was not sure: not sure.
      // 3: no guess from the rules: the labeller's answer stands alone.
      expect(r).toEqual({ kind: 'relabelled', asked: 3, placed: 2 });
      expect((await roles(two)).map((c) => c.para_role)).toEqual(['holding', 'unknown', 'holding']);
    } finally {
      await owner.query('delete from sources where id = $1', [two]);
    }
  });

  it('leaves a judgment alone once the editor has checked its labels', async () => {
    const asked: string[] = [];
    const r = await relabelSource(checked, { library, gateway: standInLabeller(asked), usage: noUsage });
    expect(r).toEqual({ kind: 'skipped', reason: 'labels_checked' });
    expect(asked).toEqual([]);
    expect((await roles(checked)).map((c) => c.para_role)).toEqual(['facts', 'unknown', 'unknown', 'unknown']);
  });

  it('finishes a judgment when the labeller fails: paragraphs "not sure", searchable, not left loading', async () => {
    const stuck = randomUUID();
    const globalId = await sharedLibraryId(owner);
    // Everything it writes is inside try/finally, so a failure half-way leaves nothing in the library.
    try {
      await owner.query(
        `insert into sources (id, college_id, visibility, type, origin, title, court, decided_on, content_hash, status)
       values ($1, $2, 'shared', 'judgment', 'indian_kanoon', $3, 'Supreme Court of India', '1978-01-25', $4, 'processing')`,
        [stuck, globalId, `Labeller Down v. Union ${tag}`, `rl-down-${stuck}`],
      );
      for (let i = 1; i <= 2; i++)
        await owner.query(
          `insert into chunks (college_id, visibility, source_id, source_type, status, seq, kind, para_no, para_no_source,
                             opinion, court, decided_on, header, text, content_hash)
         values ($1, 'shared', $2, 'judgment', 'processing', $3::int, 'paragraph', $3::text, 'court', 'majority', 'Supreme Court of India',
                 '1978-01-25', $4, $5, $6)`,
          [
            globalId,
            stuck,
            String(i),
            `Labeller Down › para ${i}`,
            `Paragraph ${i} of the case.`,
            `rl-down-${stuck}-${i}`,
          ],
        );
      const down: Gateway = {
        run: async () => {
          throw new Error('credit balance is too low');
        },
      };
      const r = await finishSource(stuck, {
        library,
        voyage: fakeVoyage,
        gateway: down,
        usage: noUsage,
        embedModel: 'voyage-law-2',
      });
      expect(r).toMatchObject({ labelled: 0, embedded: 2, status: 'provisional' });
      const rows = (
        await owner.query<{ para_role: string; status: string; embedded: boolean }>(
          'select para_role, status, embedding is not null as embedded from chunks where source_id = $1 order by seq',
          [stuck],
        )
      ).rows;
      expect(rows).toEqual([
        { para_role: 'unknown', status: 'provisional', embedded: true },
        { para_role: 'unknown', status: 'provisional', embedded: true },
      ]);
    } finally {
      await owner.query('delete from review_queue where ref_id = $1', [stuck]);
      await owner.query('delete from sources where id = $1', [stuck]);
    }
  });
});
