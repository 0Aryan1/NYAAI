/**
 * Library editor review of law texts (Acts and the Constitution): the list with missing section numbers, approving a
 * text a lookup loaded, marking an official one sampled, reading it again (the job keeps it as it is), and removing
 * and putting back a source. Teachers cannot reach any of it. Creates its own college, users and Acts.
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
import type { IndiaCode } from '../../src/services/india-code/index.ts';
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
    return (await c.query("select to_regclass('public.library_gaps') is not null as ok")).rows[0]?.ok === true;
  } catch {
    return false;
  } finally {
    await c.end().catch(() => {});
  }
}
const up = await stackUp();

describe.skipIf(!up)('library editor: law texts (integration)', () => {
  let owner: pg.Pool, app: pg.Pool, redis: Redis;
  const college = randomUUID();
  // Starts with a letter: it follows an Act's name, and "Act 1705ab3c" would read as a year (see gaps.test.ts).
  const tag = college.slice(0, 8).replace(/^\d/, (d) => 'ghijklmnop'[Number(d)]!);
  const lookupAct = randomUUID(); // a gap lookup loaded it: provisional, sections 1, 2, 5 (3 and 4 missing)
  const officialAct = randomUUID(); // loaded from a pack: live, whole
  const gap = randomUUID();
  const jobs: { name: string; data: unknown }[] = [];
  const stuck = randomUUID(); // a judgment left in "processing" with its paragraphs read
  const wrongJudgment = randomUUID();
  const newItem = randomUUID(); // India Code's item for an Act the library does not hold
  const asked: string[] = [];
  // India Code, standing in: two Acts named like her words, one the library holds (the lookup Act), one it does not.
  const indiaCode: IndiaCode = {
    findCentralActs: async (name) => {
      asked.push(name);
      return [
        {
          itemId: randomUUID(),
          title: `The Zebra Crossing Lookup Act ${tag}, 1999`,
          year: 1999,
          actNumber: '7',
          repealed: false,
          pageUrl: 'https://indiacode.gov.in/handle/1',
        },
        {
          itemId: newItem,
          title: `The Zebra Stripes Act ${tag}, 2001`,
          year: 2001,
          actNumber: '3',
          repealed: false,
          pageUrl: 'https://indiacode.gov.in/handle/2',
        },
      ];
    },
    englishPdf: async (itemId) => (itemId === newItem ? `https://indiacode.gov.in/x/${tag}.pdf` : null),
  };

  beforeAll(async () => {
    owner = new pg.Pool({ connectionString: process.env.DATABASE_URL_MIGRATE, max: 2 });
    app = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    redis = new Redis(process.env.REDIS_URL!, { maxRetriesPerRequest: null });
    await owner.query("insert into colleges (id, name, slug) values ($1, 'Law Texts College', $2)", [
      college,
      `lt-${college}`,
    ]);
    for (const [email, role] of [
      [`ed-${tag}@lt.test`, 'library_editor'],
      [`t-${tag}@lt.test`, 'teacher'],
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
    for (const [id, status, sections] of [
      [lookupAct, 'provisional', ['1', '2', '5']],
      [officialAct, 'live', ['1', '2', '2A', '3']],
    ] as const) {
      const name = `Zebra Crossing ${id === lookupAct ? 'Lookup' : 'Official'} Act ${tag}`;
      await owner.query(
        `insert into sources (id, college_id, visibility, type, origin, title, act_name, act_year, url, storage_key, content_hash, status, missing_sections)
         values ($1, $2, 'shared', 'act', 'india_code', $3, $3, 1999, 'https://www.indiacode.nic.in/x.pdf', $4, $5, $6, $7)`,
        [id, g, name, `sources/india_code/${id}.pdf`, `lt-${id}`, status, id === lookupAct ? [3, 4] : []],
      );
      for (const [i, n] of sections.entries())
        await owner.query(
          `insert into chunks (college_id, visibility, source_id, seq, kind, section, act_name, header, source_type, text, content_hash, status)
           values ($1, 'shared', $2, $3, 'section', $4, $5, $6, 'act', $7, $8, $9)`,
          [g, id, i + 1, n, name, `${name} › s. ${n} Rule ${n}`, `${n}. Rule ${n}.—Text.`, `ltc-${id}-${n}`, status],
        );
      await owner.query("insert into review_queue (college_id, kind, ref_id) values ($1, 'provisional_source', $2)", [
        g,
        id,
      ]);
    }
    for (const [id, status] of [
      [stuck, 'processing'],
      [wrongJudgment, 'provisional'],
    ] as const) {
      await owner.query(
        `insert into sources (id, college_id, visibility, type, origin, title, court, decided_on, content_hash, status)
         values ($1, $2, 'shared', 'judgment', 'indian_kanoon', $3, 'Supreme Court of India', '1999-01-01', $4, $5)`,
        [id, g, `Zebra v. Crossing ${tag} ${status}`, `ltj-${id}`, status],
      );
      await owner.query(
        `insert into chunks (college_id, visibility, source_id, seq, kind, para_no, opinion, source_type, text, content_hash, status)
         values ($1, 'shared', $2, 1, 'paragraph', '1', 'majority', 'judgment', 'We hold that zebras may cross.', $3, $4)`,
        [g, id, `ltjc-${id}`, status],
      );
    }
    await owner.query(
      `insert into library_gaps (id, college_id, question_key, question, kind, loaded_source_ids, state)
       values ($1, $2, $3, 'What does the Zebra Crossing Act say?', 'act', $4, 'loaded')`,
      [gap, g, `lt-${tag}`, [lookupAct]],
    );
  });

  afterAll(async () => {
    if (!owner) return;
    await owner.query('delete from review_queue where ref_id = any($1)', [[lookupAct, officialAct, gap]]);
    await owner.query('delete from library_gaps where id = $1', [gap]);
    await owner.query('delete from review_queue where ref_id = any($1)', [[stuck, wrongJudgment]]);
    await owner.query(`delete from sources where id = any($1) or (origin = 'india_code' and title like $2)`, [
      [lookupAct, officialAct, stuck, wrongJudgment],
      `%Zebra Stripes Act ${tag}%`,
    ]);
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
      ALLOWED_EMAIL_DOMAINS: 'lt.test',
      LOG_LEVEL: 'silent',
      NODE_ENV: 'development',
      DEV_LOGIN: 'true',
    });
    const ingest = {
      add: async (name: string, data: unknown) => (jobs.push({ name, data }), { id: `job-${jobs.length}` }),
    } as never;
    const agent = request.agent(
      createApp({ config, logger: pino({ level: 'silent' }), pool: app, redis, queues: { ingest }, indiaCode }),
    );
    const login = await agent.post('/api/v1/auth/dev-login').set('x-forwarded-for', ip).send({ email }).expect(204);
    return { agent, csrf: csrfFrom(login) };
  };

  type Item = { id: string; status: string; sections: number; missingSections: number[]; checked: boolean };
  const mine = (body: { lawTexts: Item[] }, id: string) => body.lawTexts.find((x) => x.id === id)!;
  /** This test's law texts, removed ones too: its own words, on the "all" and "removed" tabs. */
  const lawTexts = async (agent: ReturnType<typeof request.agent>) => {
    const all = (await agent.get(`/api/v1/library/law-texts?tab=all&q=${tag}`).expect(200)).body;
    const removed = (await agent.get(`/api/v1/library/law-texts?tab=removed&q=${tag}`).expect(200)).body;
    return { lawTexts: [...all.lawTexts, ...removed.lawTexts], counts: all.counts };
  };

  it('lists law texts with their missing sections and what is left to do; teachers cannot', async () => {
    const t = await signIn(`t-${tag}@lt.test`, `10.81.${tag.charCodeAt(0)}.1`);
    await t.agent.get('/api/v1/library/law-texts').expect(403);

    const ed = await signIn(`ed-${tag}@lt.test`, `10.82.${tag.charCodeAt(0)}.1`);
    const list = await lawTexts(ed.agent);
    expect(mine(list, lookupAct)).toMatchObject({
      status: 'provisional',
      sections: 3,
      missingSections: [3, 4],
      checked: false,
      loadedByLookup: true,
    });
    // 2A is a section of its own, not a gap; nothing is missing.
    expect(mine(list, officialAct)).toMatchObject({ sections: 4, missingSections: [], checked: false });

    const one = (await ed.agent.get(`/api/v1/library/law-texts/${lookupAct}`).expect(200)).body;
    expect(one.sectionList.map((s: { number: string; title: string }) => `${s.number}: ${s.title}`)).toEqual([
      '1: s. 1 Rule 1',
      '2: s. 2 Rule 2',
      '5: s. 5 Rule 5',
    ]);
    // The library home counts this desk the same way: a text with missing sections, and a source still loading.
    const home = (await ed.agent.get('/api/v1/library/overview').expect(200)).body;
    expect(home.lawTexts.withMissingSections).toBeGreaterThanOrEqual(1);
    expect(home.lawTexts.toCheck).toBeGreaterThanOrEqual(2);
    expect(home.stillLoading).toBeGreaterThanOrEqual(1);
    expect(home.topics.empty + home.topics.partial + home.topics.covered).toBeGreaterThanOrEqual(0);
    await t.agent.get('/api/v1/library/overview').expect(403);
    // The gap that loaded it links to it.
    const gaps = (await ed.agent.get('/api/v1/library/gaps?state=all').expect(200)).body.gaps;
    expect(gaps.find((x: { id: string }) => x.id === gap).loadedSources).toEqual([
      { id: lookupAct, type: 'act', title: expect.stringContaining('Lookup Act'), status: 'provisional' },
    ]);
  });

  it('approves a lookup-loaded text and marks an official one sampled', async () => {
    const ed = await signIn(`ed-${tag}@lt.test`, `10.83.${tag.charCodeAt(0)}.1`);
    // An official live text is not "waiting for approval".
    await ed.agent.post(`/api/v1/library/law-texts/${officialAct}/approve`).set('x-csrf-token', ed.csrf).expect(404);
    await ed.agent.post(`/api/v1/library/law-texts/${lookupAct}/approve`).set('x-csrf-token', ed.csrf).expect(204);
    await ed.agent.post(`/api/v1/library/law-texts/${officialAct}/checked`).set('x-csrf-token', ed.csrf).expect(204);
    const list = await lawTexts(ed.agent);
    expect(mine(list, lookupAct)).toMatchObject({ status: 'live', checked: true });
    expect(mine(list, officialAct)).toMatchObject({ status: 'live', checked: true });
    const chunks = await owner.query("select count(*)::int n from chunks where source_id = $1 and status = 'live'", [
      lookupAct,
    ]);
    expect(chunks.rows[0]!.n).toBe(3);
  });

  it('queues a reload of a stored text', async () => {
    const ed = await signIn(`ed-${tag}@lt.test`, `10.84.${tag.charCodeAt(0)}.1`);
    const r = await ed.agent
      .post(`/api/v1/library/law-texts/${lookupAct}/reload`)
      .set('x-csrf-token', ed.csrf)
      .expect(202);
    expect(r.body.jobId).toMatch(/^job-/);
    expect(jobs.at(-1)).toEqual({
      name: 'ingest.source',
      data: { sourceId: lookupAct, requestedBy: expect.any(String) },
    });
  });

  it('removes a source with a reason, hides it, and puts it back as not yet reviewed', async () => {
    const ed = await signIn(`ed-${tag}@lt.test`, `10.85.${tag.charCodeAt(0)}.1`);
    await ed.agent
      .post(`/api/v1/library/sources/${officialAct}/retire`)
      .set('x-csrf-token', ed.csrf)
      .send({ reason: 'An older edition' })
      .expect(204);
    let list = await lawTexts(ed.agent);
    expect(mine(list, officialAct)).toMatchObject({ status: 'retired', note: 'An older edition' });
    const hidden = await owner.query(
      "select count(*)::int n from chunks where source_id = $1 and status <> 'retired'",
      [officialAct],
    );
    expect(hidden.rows[0]!.n).toBe(0);
    // A removed text cannot be loaded again until it is put back.
    await ed.agent.post(`/api/v1/library/law-texts/${officialAct}/reload`).set('x-csrf-token', ed.csrf).expect(400);

    await ed.agent.post(`/api/v1/library/sources/${officialAct}/restore`).set('x-csrf-token', ed.csrf).expect(204);
    list = await lawTexts(ed.agent);
    expect(mine(list, officialAct)).toMatchObject({ status: 'provisional', checked: false, note: null });
    const back = await owner.query(
      "select count(*)::int n from chunks where source_id = $1 and status = 'provisional'",
      [officialAct],
    );
    expect(back.rows[0]!.n).toBe(4);
    // Putting back something that was not removed is refused.
    await ed.agent.post(`/api/v1/library/sources/${officialAct}/restore`).set('x-csrf-token', ed.csrf).expect(404);
  });

  it('finds Acts on India Code, marks the one held, loads a new one and refuses one already held', async () => {
    const ed = await signIn(`ed-${tag}@lt.test`, `10.86.${tag.charCodeAt(0)}.1`);
    const found = (await ed.agent.get(`/api/v1/library/india-code?q=Zebra ${tag}`).expect(200)).body.candidates;
    expect(asked.at(-1)).toBe(`Zebra ${tag}`);
    // Newest first; the Act the library holds says so.
    expect(found.map((c: { title: string; held: { id: string } | null }) => [c.title, c.held?.id ?? null])).toEqual([
      [`The Zebra Stripes Act ${tag}, 2001`, null],
      [`The Zebra Crossing Lookup Act ${tag}, 1999`, lookupAct],
    ]);
    await ed.agent.get('/api/v1/library/india-code?q=ab').expect(400);

    const held = await ed.agent
      .post('/api/v1/library/law-texts/india-code')
      .set('x-csrf-token', ed.csrf)
      .send({ itemId: found[1].itemId, title: found[1].title, year: 1999 })
      .expect(409);
    expect(held.body.error).toMatchObject({ code: 'ALREADY_IN_LIBRARY', details: { sourceId: lookupAct } });

    const added = await ed.agent
      .post('/api/v1/library/law-texts/india-code')
      .set('x-csrf-token', ed.csrf)
      .send({ itemId: newItem, title: found[0].title, year: 2001 })
      .expect(202);
    expect(jobs.at(-1)).toEqual({
      name: 'ingest.source',
      data: { sourceId: added.body.sourceId, requestedBy: expect.any(String) },
    });
    const row = await owner.query('select title, act_name, act_year, url, status from sources where id = $1', [
      added.body.sourceId,
    ]);
    expect(row.rows[0]).toEqual({
      title: `The Zebra Stripes Act ${tag}, 2001`,
      act_name: `Zebra Stripes Act ${tag}`,
      act_year: 2001,
      url: `https://indiacode.gov.in/x/${tag}.pdf`,
      status: 'processing',
    });
  });

  it('finishes again only a source left in processing', async () => {
    const ed = await signIn(`ed-${tag}@lt.test`, `10.87.${tag.charCodeAt(0)}.1`);
    await ed.agent.post(`/api/v1/library/sources/${lookupAct}/finish`).set('x-csrf-token', ed.csrf).expect(400);
    const r = await ed.agent.post(`/api/v1/library/sources/${stuck}/finish`).set('x-csrf-token', ed.csrf).expect(202);
    expect(r.body.jobId).toMatch(/^job-/);
    expect(jobs.at(-1)).toEqual({ name: 'ingest.finish', data: { sourceId: stuck, requestedBy: expect.any(String) } });
  });

  it('removes a wrong judgment: it stays listed under Removed with the reason', async () => {
    const ed = await signIn(`ed-${tag}@lt.test`, `10.88.${tag.charCodeAt(0)}.1`);
    await ed.agent
      .post(`/api/v1/library/sources/${wrongJudgment}/retire`)
      .set('x-csrf-token', ed.csrf)
      .send({ reason: 'Not the judgment teachers mean' })
      .expect(204);
    const list = (await ed.agent.get(`/api/v1/library/judgments?tab=removed&q=${tag}`).expect(200)).body.judgments;
    expect(list.find((x: { id: string }) => x.id === wrongJudgment)).toMatchObject({
      status: 'retired',
      note: 'Not the judgment teachers mean',
    });
    const one = (await ed.agent.get(`/api/v1/library/judgments/${wrongJudgment}`).expect(200)).body;
    expect(one).toMatchObject({ status: 'retired', note: 'Not the judgment teachers mean' });
  });
});
