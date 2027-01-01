/**
 * Indian Kanoon's terms as data (migration 0041): a Kanoon judgment shows the "powered by IKanoon" logo with its
 * credit, one with a permission of its own or from another place does not; how long Kanoon texts may be kept is the
 * terms row's keep_days, and changing it re-dates every Kanoon work held (null = kept permanently); the About list
 * carries each credit with its logo. Everything runs in one transaction that is rolled back, so the real terms row and
 * library are never changed.
 */
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sourceCredits } from '../../src/services/about/index.ts';
import { sharedLibraryId } from '../helpers.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
try {
  process.loadEnvFile(path.resolve(here, '../../../../.env'));
} catch {
  /* CI passes env directly */
}

async function stackUp(): Promise<boolean> {
  if (!process.env.DATABASE_URL_MIGRATE) return false;
  const c = new pg.Client({ connectionString: process.env.DATABASE_URL_MIGRATE, connectionTimeoutMillis: 1500 });
  try {
    await c.connect();
    return (
      await c.query(
        "select exists (select 1 from information_schema.columns where table_name = 'library_terms' and column_name = 'keep_days') as ok",
      )
    ).rows[0]?.ok;
  } catch {
    return false;
  } finally {
    await c.end().catch(() => {});
  }
}
const up = await stackUp();

describe.skipIf(!up)("Indian Kanoon's terms (integration)", () => {
  let c: pg.Client;
  let kanoonId: string, ownPermissionId: string, officialId: string;

  beforeAll(async () => {
    c = new pg.Client({ connectionString: process.env.DATABASE_URL_MIGRATE });
    await c.connect();
    await c.query('begin');
    const globalId = await sharedLibraryId(c);
    const judgment = async (origin: string, fetchedAt: string | null, permission: string | null) => {
      const id = randomUUID();
      await c.query(
        `insert into sources (id, college_id, visibility, type, origin, title, court, court_level, decided_on, content_hash,
                              status, fetched_at, expires_at, permission_ref)
         values ($1, $2, 'shared', 'judgment', $3, $4, 'Supreme Court of India', 'supreme_court', '1890-01-01', $5, 'live',
                 $6, $6::timestamptz + interval '30 days', $7)`,
        [id, globalId, origin, `Terms test ${id}`, `terms-${id}`, fetchedAt, permission],
      );
      return id;
    };
    kanoonId = await judgment('indian_kanoon', '2026-12-01T00:00:00Z', null);
    ownPermissionId = await judgment('indian_kanoon', '2026-12-01T00:00:00Z', 'Letter of 1 Jan 2027');
    officialId = await judgment('court_site', null, null);
  });

  afterAll(async () => {
    await c?.query('rollback').catch(() => {});
    await c?.end();
  });

  const logoOf = async (id: string) =>
    (
      await c.query<{ logo: string | null }>(
        'select library_credit_logo(origin, via, permission_ref) as logo from sources where id = $1',
        [id],
      )
    ).rows[0]!.logo;
  const expiryOf = async (id: string) =>
    (await c.query<{ e: Date | null }>('select expires_at as e from sources where id = $1', [id])).rows[0]!.e;

  it('a Kanoon judgment carries the terms: non-commercial, its credit, and the logo; others do not show the logo', async () => {
    const row = (
      await c.query<{ credit: string; use_scope: string }>(
        'select credit, use_scope::text from sources where id = $1',
        [kanoonId],
      )
    ).rows[0]!;
    expect(row.use_scope).toBe('non_commercial');
    expect(row.credit).toContain('powered by IKanoon');
    expect(await logoOf(kanoonId)).toBe('ikanoon');
    expect(await logoOf(ownPermissionId)).toBeNull(); // its own permission: its own credit only
    expect(await logoOf(officialId)).toBeNull(); // another place's terms ask for no logo
  });

  it('how long Kanoon texts are kept follows the terms row, for every work already held', async () => {
    await c.query("update library_terms set keep_days = 7 where key = 'indian_kanoon'");
    expect((await expiryOf(kanoonId))?.toISOString()).toBe('2026-12-08T00:00:00.000Z');
    await c.query("update library_terms set keep_days = null where key = 'indian_kanoon'");
    expect(await expiryOf(kanoonId)).toBeNull();
    // A work with a permission of its own keeps its own dates; another place's works are not touched.
    expect(await expiryOf(ownPermissionId)).not.toBeNull();
  });

  it('the About list gives each credit once, with its logo', async () => {
    const { sources } = await sourceCredits(c as unknown as pg.PoolClient);
    const kanoon = sources.find((s) => s.creditLogo === 'ikanoon');
    expect(kanoon?.credit).toContain('powered by IKanoon');
    expect(kanoon!.works).toBeGreaterThanOrEqual(1);
    expect(new Set(sources.map((s) => `${s.credit}|${s.creditLogo}`)).size).toBe(sources.length);
  });
});
