/**
 * Topic coverage and editing for the library editor: every topic with its key sections and leading cases, a new
 * topic (a second with the same name refused), renaming, linking a section of a law text (by its number) and a
 * judgment (confirmed), unlinking, and removed sources never counted. Teachers cannot. Creates its own data.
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
import { csrfFrom, sharedLibraryId } from '../helpers.ts';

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
    return (await c.query("select to_regclass('public.concept_links') is not null as ok")).rows[0]?.ok === true;
  } catch {
    return false;
  } finally {
    await c.end().catch(() => {});
  }
}
const up = await stackUp();

describe.skipIf(!up)('library editor: topic coverage and editing (integration)', () => {
  let owner: pg.Pool, app: pg.Pool, redis: Redis;
  const college = randomUUID();
  const tag = college.slice(0, 8);
  const act = randomUUID();
  const judgment = randomUUID();
  const gone = randomUUID(); // a removed judgment: never counted
  const subject = `Zebra Law ${tag}`;

  beforeAll(async () => {
    owner = new pg.Pool({ connectionString: process.env.DATABASE_URL_MIGRATE, max: 2 });
    app = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    redis = new Redis(process.env.REDIS_URL!, { maxRetriesPerRequest: null });
    await owner.query("insert into colleges (id, name, slug) values ($1, 'Topics College', $2)", [
      college,
      `tc-${college}`,
    ]);
    for (const [email, role] of [
      [`ed-${tag}@tc.test`, 'library_editor'],
      [`t-${tag}@tc.test`, 'teacher'],
    ] as const) {
      const id = randomUUID();
      await owner.query('insert into users (id, college_id, email, name, role) values ($1, $2, $3, $4, $5)', [
        id,
        college,
        email,
        email,
        role,
      ]);
      await owner.query('insert into teacher_profiles (owner_id, college_id) values ($1, $2)', [id, college]);
      await owner.query('insert into invite_allowlist (college_id, email, role) values ($1, $2, $3)', [
        college,
        email,
        role,
      ]);
    }
    const g = await sharedLibraryId(owner);
    const name = `Zebra Property Act ${tag}`;
    await owner.query(
      `insert into sources (id, college_id, visibility, type, origin, title, act_name, content_hash, status)
       values ($1, $2, 'shared', 'act', 'india_code', $3, $3, $4, 'live')`,
      [act, g, name, `tc-${act}`],
    );
    for (const [i, n] of ['52', '53A'].entries())
      await owner.query(
        `insert into chunks (college_id, visibility, source_id, seq, kind, section, act_name, header, source_type, text, content_hash, status)
         values ($1, 'shared', $2, $3, 'section', $4, $5, $6, 'act', $7, $8, 'live')`,
        [g, act, i + 1, n, name, `${name} › s. ${n} Rule ${n}`, `${n}. Rule ${n}.—Text.`, `tcc-${act}-${n}`],
      );
    for (const [id, status] of [
      [judgment, 'live'],
      [gone, 'retired'],
    ] as const)
      await owner.query(
        `insert into sources (id, college_id, visibility, type, origin, title, court, decided_on, content_hash, status)
         values ($1, $2, 'shared', 'judgment', 'court_site', $3, 'Supreme Court of India', '1972-09-25', $4, $5)`,
        [id, g, `Zebra v. Stripe ${tag} ${status}`, `tcj-${id}`, status],
      );
  });

  afterAll(async () => {
    if (!owner) return;
    await owner.query('delete from legal_concepts where subject = $1', [subject]);
    await owner.query('delete from sources where id = any($1)', [[act, judgment, gone]]);
    for (const t of ['teacher_profiles', 'invite_allowlist', 'users'])
      await owner.query(`delete from ${t} where college_id = $1`, [college]);
    await owner.query('delete from colleges where id = $1', [college]);
    await redis.del('rl_signin:::ffff:127.0.0.1', 'rl_signin:127.0.0.1', 'rl_signin:::1');
    await Promise.all([owner.end(), app.end(), redis.quit()]);
  });

  const signIn = async (email: string, ip: string) => {
    const config = parseConfig({
      DATABASE_URL: process.env.DATABASE_URL,
      REDIS_URL: process.env.REDIS_URL,
      S3_BUCKET: 'b',
      S3_ACCESS_KEY_ID: 'k',
      S3_SECRET_ACCESS_KEY: 's',
      SESSION_SECRET: 'a'.repeat(32),
      CSRF_SECRET: 'b'.repeat(32),
      ALLOWED_EMAIL_DOMAINS: 'tc.test',
      LOG_LEVEL: 'silent',
      NODE_ENV: 'development',
      DEV_LOGIN: 'true',
    });
    const agent = request.agent(createApp({ config, logger: pino({ level: 'silent' }), pool: app, redis }));
    const login = await agent.post('/api/v1/auth/dev-login').set('x-forwarded-for', ip).send({ email }).expect(204);
    return { agent, csrf: csrfFrom(login) };
  };

  type Topic = {
    conceptId: string;
    name: string;
    aliases: string[];
    keySections: { chunkId: string; number: string; title: string }[];
    leadingCases: { sourceId: string; confirmed: boolean }[];
  };
  const coverageOf = async (agent: ReturnType<typeof request.agent>, id: string): Promise<Topic> =>
    (
      await agent.get(`/api/v1/library/topics/coverage?subject=${encodeURIComponent(subject)}`).expect(200)
    ).body.topics.find((t: Topic) => t.conceptId === id);

  it('lets the editor add a topic, link a section and a case, rename it and unlink; teachers cannot', async () => {
    const t = await signIn(`t-${tag}@tc.test`, `10.91.${tag.charCodeAt(0)}.1`);
    await t.agent.get('/api/v1/library/topics/coverage').expect(403);
    await t.agent
      .post('/api/v1/library/concepts')
      .set('x-csrf-token', t.csrf)
      .send({ name: 'Part performance', subject, aliases: [] })
      .expect(403);

    const ed = await signIn(`ed-${tag}@tc.test`, `10.92.${tag.charCodeAt(0)}.1`);
    const created = await ed.agent
      .post('/api/v1/library/concepts')
      .set('x-csrf-token', ed.csrf)
      .send({ name: 'Part performance', subject, aliases: ['s. 53A', ' s. 53A ', 'part-performance'] })
      .expect(201);
    const id = created.body.conceptId as string;
    expect(await coverageOf(ed.agent, id)).toMatchObject({
      name: 'Part performance',
      aliases: ['s. 53A', 'part-performance'],
      keySections: [],
      leadingCases: [],
    });
    // The same name in the same subject is refused, whatever its case.
    await ed.agent
      .post('/api/v1/library/concepts')
      .set('x-csrf-token', ed.csrf)
      .send({ name: 'PART PERFORMANCE', subject, aliases: [] })
      .expect(400);

    // A section by its number ("s. 53A" works too); one the law text does not hold is refused.
    await ed.agent
      .post(`/api/v1/library/concepts/${id}/sections`)
      .set('x-csrf-token', ed.csrf)
      .send({ sourceId: act, section: 's. 53a' })
      .expect(204);
    await ed.agent
      .post(`/api/v1/library/concepts/${id}/sections`)
      .set('x-csrf-token', ed.csrf)
      .send({ sourceId: act, section: '99' })
      .expect(404);
    // A judgment she chose: a confirmed leading case. A removed one cannot be linked.
    await ed.agent.post(`/api/v1/library/concepts/${id}/cases/${judgment}`).set('x-csrf-token', ed.csrf).expect(204);
    await ed.agent.post(`/api/v1/library/concepts/${id}/cases/${gone}`).set('x-csrf-token', ed.csrf).expect(404);
    let topic = await coverageOf(ed.agent, id);
    expect(topic.keySections.map((s) => `${s.number}: ${s.title}`)).toEqual(['53A: s. 53A Rule 53A']);
    expect(topic.leadingCases).toEqual([expect.objectContaining({ sourceId: judgment, confirmed: true })]);

    await ed.agent
      .patch(`/api/v1/library/concepts/${id}`)
      .set('x-csrf-token', ed.csrf)
      .send({ name: 'Doctrine of part performance', subject, aliases: ['s. 53A'] })
      .expect(204);
    await ed.agent
      .delete(`/api/v1/library/concepts/${id}/sections/${topic.keySections[0]!.chunkId}`)
      .set('x-csrf-token', ed.csrf)
      .expect(204);
    topic = await coverageOf(ed.agent, id);
    expect(topic).toMatchObject({ name: 'Doctrine of part performance', aliases: ['s. 53A'], keySections: [] });

    // A removed source is not counted, even if it is linked.
    await owner.query("insert into concept_links (concept_id, source_id, kind) values ($1, $2, 'leading_case')", [
      id,
      gone,
    ]);
    topic = await coverageOf(ed.agent, id);
    expect(topic.leadingCases.map((c) => c.sourceId)).toEqual([judgment]);
  });
});
