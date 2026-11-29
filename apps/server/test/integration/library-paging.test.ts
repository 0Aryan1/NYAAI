/**
 * The library editor's lists, paged end to end (keyset): walking every page at a small page size gives each row once,
 * in the list's order; tabs and words filter before paging; each tab's count matches; a row added between two pages
 * neither repeats nor shifts one; a cursor that is not ours is refused. And the SQL rating of topics agrees with
 * `topicRating`. Creates its own judgments, Acts, gaps and topics (one subject) and removes them.
 */
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import pino from 'pino';
import request from 'supertest';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { topicRating, type TopicCoverageItem } from '@nyaai/shared';
import { createApp } from '../../src/app.ts';
import { parseConfig } from '../../src/config.ts';
import { allPages, csrfFrom, sharedLibraryId } from '../helpers.ts';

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
    return (
      (
        await c.query(
          "select exists (select 1 from information_schema.columns where column_name = 'missing_sections') ok",
        )
      ).rows[0]?.ok === true
    );
  } catch {
    return false;
  } finally {
    await c.end().catch(() => {});
  }
}
const up = await stackUp();

describe.skipIf(!up)('library lists, paged end to end (integration)', () => {
  let owner: pg.Pool, app: pg.Pool, redis: Redis;
  let ed: ReturnType<typeof request.agent>;
  const college = randomUUID();
  const tag = `pg${college.slice(0, 6)}`;
  const subject = `Paging Law ${tag}`;
  const sources: string[] = [];
  const gaps: string[] = [];

  beforeAll(async () => {
    owner = new pg.Pool({ connectionString: process.env.DATABASE_URL_MIGRATE, max: 2 });
    app = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    redis = new Redis(process.env.REDIS_URL!, { maxRetriesPerRequest: null });
    const g = await sharedLibraryId(owner);
    await owner.query("insert into colleges (id, name, slug) values ($1, 'Paging College', $2)", [
      college,
      `pg-${college}`,
    ]);
    const email = `ed-${tag}@pg.test`;
    const editor = randomUUID();
    await owner.query(
      "insert into users (id, college_id, email, name, role) values ($1, $2, $3, 'Ed', 'library_editor')",
      [editor, college, email],
    );
    await owner.query('insert into teacher_profiles (owner_id, college_id) values ($1, $2)', [editor, college]);
    await owner.query("insert into invite_allowlist (college_id, email, role) values ($1, $2, 'library_editor')", [
      college,
      email,
    ]);

    // 7 judgments: 3 done (labels checked, approved, status confirmed), 3 to check, 1 removed.
    for (let i = 0; i < 7; i++) {
      const id = randomUUID();
      sources.push(id);
      const done = i < 3;
      await owner.query(
        `insert into sources (id, college_id, visibility, type, origin, title, court, decided_on, content_hash, status, roles_sampled)
         values ($1, $2, 'shared', 'judgment', 'court_site', $3, 'Supreme Court of India', '2000-01-01', $4, $5, $6)`,
        [
          id,
          g,
          `${tag} Judgment ${String.fromCharCode(65 + i)} v. State`,
          `pgj-${id}`,
          i === 6 ? 'retired' : 'live',
          done,
        ],
      );
      if (done)
        await owner.query(
          `insert into case_treatments (cited_source_id, treatment, suggested_by, confirmed_by, confirmed_at)
           values ($1, 'good_law', 'editor', $2, now())`,
          [id, editor],
        );
    }
    // 5 Acts: 2 live and sampled, 1 live with missing sections, 2 provisional (a lookup's).
    for (let i = 0; i < 5; i++) {
      const id = randomUUID();
      sources.push(id);
      await owner.query(
        `insert into sources (id, college_id, visibility, type, origin, title, act_name, content_hash, status, missing_sections)
         values ($1, $2, 'shared', 'act', 'india_code', $3, $3, $4, $5, $6)`,
        [id, g, `${tag} Act ${i}`, `pga-${id}`, i >= 3 ? 'provisional' : 'live', i === 2 ? [4, 5] : []],
      );
      if (i >= 3)
        await owner.query("insert into review_queue (college_id, kind, ref_id) values ($1, 'provisional_source', $2)", [
          g,
          id,
        ]);
    }
    // 6 gaps with ties in teachers and asks.
    for (let i = 0; i < 6; i++) {
      const id = randomUUID();
      gaps.push(id);
      await owner.query(
        `insert into library_gaps (id, college_id, question_key, question, kind, asks, teachers, state)
         values ($1, $2, $3, $4, 'topic', $5, $6, $7)`,
        [id, g, `${tag}-${i}`, `${tag} question ${i}?`, 1 + (i % 2), 1 + (i % 3), i === 5 ? 'answered' : 'open'],
      );
    }
    // 5 topics in one subject: 2 empty, 2 partial (a key section only), 1 covered (a section and a confirmed case).
    const act = sources[7]!;
    const chunk = (
      await owner.query<{ id: string }>(
        `insert into chunks (college_id, visibility, source_id, seq, kind, section, act_name, header, source_type, text, content_hash, status)
         values ($1, 'shared', $2, 1, 'section', '1', $3, $3, 'act', '1. Text.', $4, 'live') returning id`,
        [g, act, `${tag} Act 0`, `pgc-${act}`],
      )
    ).rows[0]!.id;
    for (let i = 0; i < 5; i++) {
      const id = (
        await owner.query<{ id: string }>(
          'insert into legal_concepts (college_id, name, subject) values ($1, $2, $3) returning id',
          [g, `Topic ${i}`, subject],
        )
      ).rows[0]!.id;
      if (i >= 2)
        await owner.query(
          "insert into concept_links (concept_id, source_id, chunk_id, kind) values ($1, $2, $3, 'key_section')",
          [id, act, chunk],
        );
      if (i === 4)
        await owner.query(
          "insert into concept_links (concept_id, source_id, kind, confirmed_by, confirmed_at) values ($1, $2, 'leading_case', $3, now())",
          [id, sources[0], editor],
        );
    }

    const config = parseConfig({
      DATABASE_URL: process.env.DATABASE_URL,
      REDIS_URL: process.env.REDIS_URL,
      S3_BUCKET: 'b',
      S3_ACCESS_KEY_ID: 'k',
      S3_SECRET_ACCESS_KEY: 's',
      SESSION_SECRET: 'a'.repeat(32),
      CSRF_SECRET: 'b'.repeat(32),
      ALLOWED_EMAIL_DOMAINS: 'pg.test',
      LOG_LEVEL: 'silent',
      NODE_ENV: 'development',
      DEV_LOGIN: 'true',
      RATE_LIMIT_PER_MIN: '1000',
    });
    ed = request.agent(createApp({ config, logger: pino({ level: 'silent' }), pool: app, redis }));
    const login = await ed
      .post('/api/v1/auth/dev-login')
      .set('x-forwarded-for', `10.95.${tag.charCodeAt(2)}.1`)
      .send({ email });
    expect(login.status).toBe(204);
    csrfFrom(login);
  });

  afterAll(async () => {
    if (!owner) return;
    await owner.query('delete from legal_concepts where subject = $1', [subject]);
    await owner.query('delete from library_gaps where id = any($1)', [gaps]);
    await owner.query('delete from review_queue where ref_id = any($1)', [sources]);
    await owner.query('delete from case_treatments where cited_source_id = any($1)', [sources]);
    await owner.query('delete from sources where id = any($1)', [sources]);
    for (const t of ['teacher_profiles', 'invite_allowlist', 'users'])
      await owner.query(`delete from ${t} where college_id = $1`, [college]);
    await owner.query('delete from colleges where id = $1', [college]);
    await Promise.all([owner.end(), app.end(), redis.quit()]);
  });

  const titles = (rows: { title: string }[]) => rows.map((r) => r.title);

  it('pages judgments by title within a tab and words, with each tab counted', async () => {
    for (const limit of [1, 2, 4]) {
      const todo = await allPages<{ title: string }>(
        ed,
        `/api/v1/library/judgments?tab=todo&q=${tag}&limit=${limit}`,
        'judgments',
      );
      expect(titles(todo.items)).toEqual([
        `${tag} Judgment D v. State`,
        `${tag} Judgment E v. State`,
        `${tag} Judgment F v. State`,
      ]);
      expect(todo.first.counts).toEqual({ todo: 3, done: 3, all: 6, removed: 1 });
    }
    const done = await allPages<{ title: string }>(
      ed,
      `/api/v1/library/judgments?tab=done&q=${tag}&limit=2`,
      'judgments',
    );
    expect(titles(done.items)).toEqual([
      `${tag} Judgment A v. State`,
      `${tag} Judgment B v. State`,
      `${tag} Judgment C v. State`,
    ]);
    const removed = await allPages<{ title: string }>(
      ed,
      `/api/v1/library/judgments?tab=removed&q=${tag}`,
      'judgments',
    );
    expect(titles(removed.items)).toEqual([`${tag} Judgment G v. State`]);
    await ed.get('/api/v1/library/judgments?cursor=bm90LW91cnM').expect(400);
  });

  it('a judgment added between two pages neither repeats nor shifts the rows shown', async () => {
    const first = (await ed.get(`/api/v1/library/judgments?tab=all&q=${tag}&limit=3`).expect(200)).body;
    const extra = randomUUID();
    sources.push(extra);
    await owner.query(
      `insert into sources (id, college_id, visibility, type, origin, title, content_hash, status)
       values ($1, global_college(), 'shared', 'judgment', 'court_site', $2, $3, 'live')`,
      [extra, `${tag} Judgment 0 (sorts first) v. State`, `pgj-${extra}`],
    );
    const rest = await allPages<{ id: string; title: string }>(
      ed,
      `/api/v1/library/judgments?tab=all&q=${tag}&limit=3&cursor=${encodeURIComponent(first.nextCursor)}`,
      'judgments',
    );
    const ids = [...first.judgments, ...rest.items].map((j: { id: string }) => j.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).not.toContain(extra);
    expect(ids).toHaveLength(6);
  });

  it('pages law texts within a tab, counting missing sections and open reviews as still to check', async () => {
    const todo = await allPages<{ title: string }>(
      ed,
      `/api/v1/library/law-texts?tab=todo&q=${tag}&limit=1`,
      'lawTexts',
    );
    expect(titles(todo.items)).toEqual([`${tag} Act 2`, `${tag} Act 3`, `${tag} Act 4`]);
    expect(todo.first.counts).toEqual({ todo: 3, done: 2, all: 5, removed: 0 });
    const done = await allPages<{ title: string }>(
      ed,
      `/api/v1/library/law-texts?tab=done&q=${tag}&limit=1`,
      'lawTexts',
    );
    expect(titles(done.items)).toEqual([`${tag} Act 0`, `${tag} Act 1`]);
  });

  it('pages gaps by most teachers, most asks, most recent', async () => {
    const all = (
      await owner.query<{ id: string }>(
        `select id from library_gaps where question like $1 and state in ('open','looking','loaded')
          order by teachers desc, asks desc, last_seen_at desc, id desc`,
        [`${tag}%`],
      )
    ).rows.map((r) => r.id);
    // The shared list has other gaps too: keep this test's, in the order the pages gave them.
    const paged = (await allPages<{ id: string }>(ed, '/api/v1/library/gaps?state=waiting&limit=2', 'gaps')).items
      .map((g) => g.id)
      .filter((id) => gaps.includes(id));
    expect(paged).toEqual(all);
  });

  it('pages topics weakest first; the SQL rating agrees with topicRating; counts per rating and subject', async () => {
    const r = await allPages<TopicCoverageItem>(
      ed,
      `/api/v1/library/topics/coverage?subject=${encodeURIComponent(subject)}&limit=2`,
      'topics',
    );
    expect(r.items.map((t) => [t.name, topicRating(t)])).toEqual([
      ['Topic 0', 'empty'],
      ['Topic 1', 'empty'],
      ['Topic 2', 'partial'],
      ['Topic 3', 'partial'],
      ['Topic 4', 'covered'],
    ]);
    expect(r.first.counts).toEqual({ empty: 2, partial: 2, covered: 1 });
    const words = (await ed.get(`/api/v1/library/topics/coverage?q=${tag}`).expect(200)).body;
    expect(words.subjects).toEqual([]); // the words match no topic's name: no subject listed
    const named = (
      await ed.get(`/api/v1/library/topics/coverage?subject=${encodeURIComponent(subject)}&q=topic 4`).expect(200)
    ).body;
    expect(named.topics.map((t: TopicCoverageItem) => t.name)).toEqual(['Topic 4']);
    expect(named.subjects).toContainEqual({ subject, topics: 1 });
  });
});
