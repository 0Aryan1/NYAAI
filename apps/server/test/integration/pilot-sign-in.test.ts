/**
 * Sign-in by email list (the pilot), through the development sign-in, which follows the same rule and the same account
 * code as Google sign-in (auth_admit): a listed Gmail address gets an account in the pilot college as a teacher (with a
 * profile, so /me works); the editor and admin lists give those roles; leaving a list makes them a teacher again at
 * their next sign-in; an unlisted address is refused; a removed account stays refused. Cleans up its people (and the
 * pilot college if this test made it).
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
      (await c.query("select exists (select 1 from pg_proc where proname = 'auth_admit') ok")).rows[0]?.ok === true
    );
  } catch {
    return false;
  } finally {
    await c.end().catch(() => {});
  }
}
const up = await stackUp();

describe.skipIf(!up)('sign-in by email list (integration)', () => {
  let owner: pg.Pool, app: pg.Pool, redis: Redis;
  const tag = randomUUID().slice(0, 8);
  const teacher = `teacher-${tag}@gmail.com`;
  const editor = `editor-${tag}@gmail.com`;
  const admin = `admin-${tag}@outlook.com`;
  const stranger = `stranger-${tag}@gmail.com`;
  let pilotExisted = false;

  beforeAll(async () => {
    owner = new pg.Pool({ connectionString: process.env.DATABASE_URL_MIGRATE, max: 2 });
    app = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    redis = new Redis(process.env.REDIS_URL!, { maxRetriesPerRequest: null });
    pilotExisted = !!(await owner.query("select 1 from colleges where slug = 'pilot'")).rowCount;
  });

  afterAll(async () => {
    if (!owner) return;
    const emails = [teacher, editor, admin, stranger];
    await owner.query('delete from teacher_profiles where owner_id in (select id from users where email = any($1))', [
      emails,
    ]);
    await owner.query('delete from consents where owner_id in (select id from users where email = any($1))', [emails]);
    await owner.query('delete from users where email = any($1)', [emails]);
    await owner.query('delete from invite_allowlist where email = any($1)', [emails]);
    if (!pilotExisted)
      await owner.query(
        "delete from colleges c where c.slug = 'pilot' and not exists (select 1 from users u where u.college_id = c.id)",
      );
    await Promise.all([owner.end(), app.end(), redis.quit()]);
  });

  /** An app with these lists, signing in from its own address (the sign-in rate limit is per address). */
  const signIn = async (email: string, lists: { allowed?: string; editors?: string; admins?: string }, ip: string) => {
    const config = parseConfig({
      DATABASE_URL: process.env.DATABASE_URL,
      REDIS_URL: process.env.REDIS_URL,
      S3_BUCKET: 'b',
      S3_ACCESS_KEY_ID: 'k',
      S3_SECRET_ACCESS_KEY: 's',
      SESSION_SECRET: 'a'.repeat(32),
      CSRF_SECRET: 'b'.repeat(32),
      LOG_LEVEL: 'silent',
      NODE_ENV: 'development',
      DEV_LOGIN: 'true',
      ALLOWED_EMAILS: lists.allowed ?? `${teacher},${editor}`,
      LIBRARY_EDITOR_EMAILS: lists.editors ?? editor,
      ADMIN_EMAILS: lists.admins ?? admin,
    });
    const agent = request.agent(createApp({ config, logger: pino({ level: 'silent' }), pool: app, redis }));
    const res = await agent.post('/api/v1/auth/dev-login').set('x-forwarded-for', ip).send({ email });
    return { agent, status: res.status, body: res.body };
  };
  const row = async (email: string) =>
    (
      await owner.query<{ role: string; slug: string; profile: boolean }>(
        `select u.role, c.slug, exists (select 1 from teacher_profiles p where p.owner_id = u.id) as profile
           from users u join colleges c on c.id = u.college_id where u.email = $1`,
        [email],
      )
    ).rows[0];

  it('makes a listed Gmail account a teacher in the pilot college, who can then use the app', async () => {
    const t = await signIn(teacher.toUpperCase(), {}, `10.97.${tag.charCodeAt(0)}.1`);
    expect(t.status).toBe(204);
    expect(await row(teacher)).toEqual({ role: 'teacher', slug: 'pilot', profile: true });
    const me = (await t.agent.get('/api/v1/me').expect(200)).body;
    expect(me.user).toMatchObject({ email: teacher, role: 'teacher' });
  });

  it('gives the editor and admin roles from their lists', async () => {
    expect((await signIn(editor, {}, `10.97.${tag.charCodeAt(1)}.2`)).status).toBe(204);
    expect((await row(editor))?.role).toBe('library_editor');
    expect((await signIn(admin, {}, `10.97.${tag.charCodeAt(2)}.3`)).status).toBe(204);
    expect((await row(admin))?.role).toBe('admin');
  });

  it('makes someone who left the editor list a teacher again at their next sign-in', async () => {
    expect((await signIn(editor, { editors: '' }, `10.97.${tag.charCodeAt(3)}.4`)).status).toBe(204);
    expect((await row(editor))?.role).toBe('teacher');
  });

  it('refuses an email on no list, and a removed account even if listed', async () => {
    const s = await signIn(stranger, {}, `10.97.${tag.charCodeAt(4)}.5`);
    expect(s.status).toBe(403);
    expect(await row(stranger)).toBeUndefined();
    await owner.query("update users set status = 'removed' where email = $1", [teacher]);
    expect((await signIn(teacher, {}, `10.97.${tag.charCodeAt(5)}.6`)).status).toBe(403);
  });
});
