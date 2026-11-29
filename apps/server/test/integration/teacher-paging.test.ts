/**
 * A teacher's lists, paged end to end (keyset): her notes (all, being read, ready), her research runs, her courses,
 * and Explore's topics by words. Walking every page at a small page size gives each row once, in the list's order;
 * another teacher's rows never appear. Creates its own college, two teachers and their rows, and removes them.
 */
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import pino from 'pino';
import request from 'supertest';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.ts';
import { parseConfig } from '../../src/config.ts';
import { allPages, sharedLibraryId } from '../helpers.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
try {
  process.loadEnvFile(path.resolve(here, '../../../../.env'));
} catch {
  /* CI passes env directly */
}

async function stackUp(): Promise<boolean> {
  if (!process.env.DATABASE_URL_MIGRATE || !process.env.REDIS_URL) return false;
  const c = new pg.Client({ connectionString: process.env.DATABASE_URL_MIGRATE, connectionTimeoutMillis: 1500 });
  try {
    await c.connect();
    return (await c.query("select to_regclass('public.research_runs') is not null as ok")).rows[0]?.ok === true;
  } catch {
    return false;
  } finally {
    await c.end().catch(() => {});
  }
}
const up = await stackUp();

describe.skipIf(!up)("a teacher's lists, paged end to end (integration)", () => {
  let owner: pg.Pool, app: pg.Pool, redis: Redis;
  let agent: ReturnType<typeof request.agent>;
  const college = randomUUID();
  const tag = `tp${college.slice(0, 6)}`;
  const me = randomUUID();
  const other = randomUUID();
  const subject = `Teacher Paging ${tag}`;

  beforeAll(async () => {
    owner = new pg.Pool({ connectionString: process.env.DATABASE_URL_MIGRATE, max: 2 });
    app = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    redis = new Redis(process.env.REDIS_URL!, { maxRetriesPerRequest: null });
    await owner.query("insert into colleges (id, name, slug) values ($1, 'Teacher Paging College', $2)", [
      college,
      `tp-${college}`,
    ]);
    for (const [id, who] of [
      [me, 'me'],
      [other, 'other'],
    ] as const) {
      const email = `${who}-${tag}@tp.test`;
      await owner.query("insert into users (id, college_id, email, name, role) values ($1, $2, $3, $4, 'teacher')", [
        id,
        college,
        email,
        who,
      ]);
      await owner.query('insert into teacher_profiles (owner_id, college_id) values ($1, $2)', [id, college]);
      await owner.query("insert into invite_allowlist (college_id, email, role) values ($1, $2, 'teacher')", [
        college,
        email,
      ]);
      // Five of each, a second apart: notes (two being read), research runs and courses.
      for (let i = 0; i < 5; i++) {
        const at = `2026-11-0${i + 1} 10:00:00+00`;
        await owner.query(
          `insert into uploads (college_id, owner_id, file_name, mime, size_bytes, storage_key, status, created_at)
           values ($1, $2, $3, 'text/plain', 10, $4, $5, $6)`,
          [college, id, `${who} note ${i}.txt`, `private/${tag}/${id}/${i}`, i < 2 ? 'reading' : 'ready', at],
        );
        await owner.query(
          `insert into research_runs (college_id, owner_id, question, scope, mode, status, created_at)
           values ($1, $2, $3, '{}', 'quick', 'ready', $4)`,
          [college, id, `${who} question ${i}?`, at],
        );
        await owner.query('insert into courses (college_id, owner_id, name, created_at) values ($1, $2, $3, $4)', [
          college,
          id,
          `${who} course ${i}`,
          at,
        ]);
      }
    }
    const g = await sharedLibraryId(owner);
    for (const name of ['Beta', 'Alpha', 'Gamma'])
      await owner.query('insert into legal_concepts (college_id, name, subject, aliases) values ($1, $2, $3, $4)', [
        g,
        `${tag} ${name}`,
        subject,
        name === 'Gamma' ? [`${tag} third`] : [],
      ]);

    const config = parseConfig({
      DATABASE_URL: process.env.DATABASE_URL,
      REDIS_URL: process.env.REDIS_URL,
      S3_BUCKET: 'b',
      S3_ACCESS_KEY_ID: 'k',
      S3_SECRET_ACCESS_KEY: 's',
      SESSION_SECRET: 'a'.repeat(32),
      CSRF_SECRET: 'b'.repeat(32),
      ALLOWED_EMAIL_DOMAINS: 'tp.test',
      LOG_LEVEL: 'silent',
      NODE_ENV: 'development',
      DEV_LOGIN: 'true',
      RATE_LIMIT_PER_MIN: '1000',
    });
    agent = request.agent(createApp({ config, logger: pino({ level: 'silent' }), pool: app, redis }));
    await agent
      .post('/api/v1/auth/dev-login')
      .set('x-forwarded-for', `10.96.${tag.charCodeAt(2)}.1`)
      .send({ email: `me-${tag}@tp.test` })
      .expect(204);
  });

  afterAll(async () => {
    if (!owner) return;
    await owner.query('delete from legal_concepts where subject = $1', [subject]);
    for (const t of ['uploads', 'research_runs', 'courses', 'teacher_profiles', 'invite_allowlist', 'users'])
      await owner.query(`delete from ${t} where college_id = $1`, [college]);
    await owner.query('delete from colleges where id = $1', [college]);
    await Promise.all([owner.end(), app.end(), redis.quit()]);
  });

  it('pages her notes newest first, all or by state, never another teacher’s', async () => {
    const names = (rows: { fileName: string }[]) => rows.map((r) => r.fileName);
    const all = await allPages<{ fileName: string }>(agent, '/api/v1/notes?limit=2', 'notes');
    expect(names(all.items)).toEqual([4, 3, 2, 1, 0].map((i) => `me note ${i}.txt`));
    const busy = await allPages<{ fileName: string }>(agent, '/api/v1/notes?status=busy&limit=1', 'notes');
    expect(names(busy.items)).toEqual(['me note 1.txt', 'me note 0.txt']);
    const ready = await allPages<{ fileName: string }>(agent, '/api/v1/notes?status=ready&limit=2', 'notes');
    expect(names(ready.items)).toEqual(['me note 4.txt', 'me note 3.txt', 'me note 2.txt']);
  });

  it('pages her research runs newest first, and her courses oldest first', async () => {
    const runs = await allPages<{ question: string }>(agent, '/api/v1/research?limit=2', 'runs');
    expect(runs.items.map((r) => r.question)).toEqual([4, 3, 2, 1, 0].map((i) => `me question ${i}?`));
    const courses = await allPages<{ name: string }>(agent, '/api/v1/courses?limit=2', 'courses');
    expect(courses.items.map((c) => c.name)).toEqual([0, 1, 2, 3, 4].map((i) => `me course ${i}`));
  });

  it("pages Explore's topics by subject and name, matched by name or other names", async () => {
    const all = await allPages<{ name: string }>(agent, `/api/v1/explore/concepts?q=${tag}&limit=1`, 'concepts');
    expect(all.items.map((c) => c.name)).toEqual([`${tag} Alpha`, `${tag} Beta`, `${tag} Gamma`]);
    const alias = await allPages<{ name: string }>(agent, `/api/v1/explore/concepts?q=${tag} third`, 'concepts');
    expect(alias.items.map((c) => c.name)).toEqual([`${tag} Gamma`]);
  });
});
