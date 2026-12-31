/**
 * The word search's index function (`search_word_matches`, migration 0040) runs with the owner's rights, so it must
 * keep chunks_read itself: a teacher finds the shared library and her own college's shared material, and her own
 * private notes only when she names them; never another teacher's notes or another college's material. And the
 * search reads every row it returns under chunks_read as well, so a wrong id could not be shown anyway.
 * Creates two colleges, two teachers and their rows, and removes them.
 */
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '@nyaai/db';
import { sharedLibraryId } from '../helpers.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
try {
  process.loadEnvFile(path.resolve(here, '../../../../.env'));
} catch {
  /* CI passes env directly */
}

async function stackUp(): Promise<boolean> {
  if (!process.env.DATABASE_URL_MIGRATE || !process.env.DATABASE_URL) return false;
  const c = new pg.Client({ connectionString: process.env.DATABASE_URL_MIGRATE, connectionTimeoutMillis: 1500 });
  try {
    await c.connect();
    return (
      (await c.query("select to_regprocedure('search_word_matches(tsquery, uuid[], integer)') is not null as ok"))
        .rows[0]?.ok === true
    );
  } catch {
    return false;
  } finally {
    await c.end().catch(() => {});
  }
}
const up = await stackUp();

describe.skipIf(!up)('word search index function keeps the privacy rule (integration)', () => {
  let owner: pg.Pool, app: pg.Pool;
  const tag = randomUUID().slice(0, 8);
  // A word no real paragraph has, in every test row, so only test rows can match.
  const word = `quillwort${tag.replace(/[0-9]/g, '')}`;
  const [collegeA, collegeB, teacherA, teacherB] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  const [sharedLib, sharedA, notesA] = [randomUUID(), randomUUID(), randomUUID()];
  const rows: Record<string, string> = {};

  beforeAll(async () => {
    owner = new pg.Pool({ connectionString: process.env.DATABASE_URL_MIGRATE, max: 2 });
    app = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    const globalId = await sharedLibraryId(owner);
    for (const [id, college] of [
      [collegeA, 'A'],
      [collegeB, 'B'],
    ])
      await owner.query('insert into colleges (id, name, slug) values ($1, $2, $3)', [
        id,
        `Privacy ${college}`,
        `pv-${college}-${tag}`,
      ]);
    for (const [id, college, who] of [
      [teacherA, collegeA, 'a'],
      [teacherB, collegeB, 'b'],
    ])
      await owner.query("insert into users (id, college_id, email, name, role) values ($1, $2, $3, 'T', 'teacher')", [
        id,
        college,
        `pv-${who}-${tag}@pv.test`,
      ]);
    const source = async (
      id: string,
      key: string,
      college: string,
      visibility: 'shared' | 'private',
      ownerId: string | null,
    ) => {
      await owner.query(
        `insert into sources (id, college_id, owner_id, visibility, type, origin, title, content_hash, status)
         values ($1, $2, $3, $4, $5, $6, $7, $8, 'live')`,
        [
          id,
          college,
          ownerId,
          visibility,
          visibility === 'private' ? 'teacher_note' : 'paper',
          visibility === 'private' ? 'upload' : 'publisher',
          `Privacy ${key} ${tag}`,
          `pv-${key}-${tag}`,
        ],
      );
      rows[key] = (
        await owner.query<{ id: string }>(
          `insert into chunks (college_id, owner_id, visibility, source_id, source_type, status, seq, kind, text, content_hash)
           values ($1, $2, $3, $4, $5, 'live', 1, 'paragraph', $6, $7) returning id`,
          [
            college,
            ownerId,
            visibility,
            id,
            visibility === 'private' ? 'teacher_note' : 'paper',
            `The ${word} doctrine, as the ${key} row states it.`,
            `pv-${key}-${tag}-1`,
          ],
        )
      ).rows[0]!.id;
    };
    await source(sharedLib, 'library', globalId, 'shared', null);
    await source(sharedA, 'collegeA', collegeA, 'shared', null);
    await source(notesA, 'notesA', collegeA, 'private', teacherA);
  });

  afterAll(async () => {
    if (!owner) return;
    await owner.query('delete from sources where id = any($1)', [[sharedLib, sharedA, notesA]]);
    await owner.query('delete from users where id = any($1)', [[teacherA, teacherB]]);
    await owner.query('delete from colleges where id = any($1)', [[collegeA, collegeB]]);
    await Promise.all([owner.end(), app.end()]);
  });

  const found = (userId: string, collegeId: string, notes: string[]) =>
    withTenant(app, { userId, collegeId, role: 'teacher' }, async (c) =>
      (
        await c.query<{ id: string }>("select id from search_word_matches(to_tsquery('english', $1), $2, 50)", [
          word,
          notes,
        ])
      ).rows
        .map((r) => r.id)
        .sort(),
    );

  it('finds the shared library and her own college, and her own notes only when she names them', async () => {
    expect(await found(teacherA, collegeA, [])).toEqual([rows.library!, rows.collegeA!].sort());
    expect(await found(teacherA, collegeA, [notesA])).toEqual([rows.library!, rows.collegeA!, rows.notesA!].sort());
  });

  it("never finds another teacher's notes or another college's material, even when they are named", async () => {
    expect(await found(teacherB, collegeB, [notesA])).toEqual([rows.library!]);
  });

  it('with no one signed in, finds the shared library only', async () => {
    const c = await app.connect();
    try {
      // The app role with no user or college set: what a request before sign-in would carry.
      const r = await c.query<{ id: string }>("select id from search_word_matches(to_tsquery('english', $1), $2, 50)", [
        word,
        [notesA],
      ]);
      expect(r.rows.map((x) => x.id)).toEqual([rows.library!]);
    } finally {
      c.release();
    }
  });
});
