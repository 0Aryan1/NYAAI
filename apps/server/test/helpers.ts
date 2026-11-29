/**
 * Shared helpers for the server tests: a word-overlap fake of Voyage (no network, no cost), and the CSRF token from
 * a sign-in's cookies, and the shared library's college for integration tests. The fake's embedding is the one the browser journeys use; its reranker scores a passage by
 * the plain share of the question's words it holds, which the tests' expected orders are written against.
 */
import type pg from 'pg';
import type request from 'supertest';
import { bagOfWordsVector, words } from '../src/services/voyage/fake.ts';
import type { Voyage } from '../src/services/voyage/index.ts';

export { words };
export const fakeVector = bagOfWordsVector;

export const fakeVoyage: Voyage = {
  embed: async (texts) => texts.map(fakeVector),
  rerank: async (query, docs) => {
    const q = new Set(words(query.split('Question:').pop() ?? query));
    return docs
      .map((d, index) => {
        const w = new Set(words(d));
        return { index, score: q.size ? [...q].filter((x) => w.has(x)).length / q.size : 0 };
      })
      .sort((a, b) => b.score - a.score);
  },
};

/** The CSRF token the server set at sign-in (the `nyaai_csrf` cookie), for the `x-csrf-token` header. */
export function csrfFrom(res: request.Response): string {
  const cookie = ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((c) => c.startsWith('nyaai_csrf='));
  if (!cookie) throw new Error('no CSRF cookie in the response');
  return decodeURIComponent(cookie.split(';')[0]!.slice('nyaai_csrf='.length));
}

/**
 * The shared library's college (`is_global`), made if this database has none yet. Each integration test gets it this
 * way, never by assuming another test or the dev seed made it first: on a fresh database (CI) the test files run in
 * parallel and in no fixed order.
 */
export async function sharedLibraryId(owner: pg.Pool | pg.Client): Promise<string> {
  await owner.query(
    "insert into colleges (name, slug, is_global) values ('Shared library', 'global', true) on conflict do nothing",
  );
  const r = await owner.query<{ id: string }>('select id from colleges where is_global');
  return r.rows[0]!.id;
}

/**
 * Every row of a paged list (`?cursor=&limit=`), following `nextCursor` page by page, and the first page as it came
 * (for its counts). `key` names the rows in the answer (`judgments`, `lawTexts`, …).
 */
export async function allPages<T = Record<string, unknown>>(
  agent: ReturnType<typeof request.agent>,
  url: string,
  key: string,
): Promise<{ items: T[]; first: Record<string, unknown> }> {
  const items: T[] = [];
  let first: Record<string, unknown> | null = null;
  let cursor: string | null = null;
  for (let i = 0; i < 200; i++) {
    const sep = url.includes('?') ? '&' : '?';
    const body = (await agent.get(cursor ? `${url}${sep}cursor=${encodeURIComponent(cursor)}` : url).expect(200))
      .body as Record<string, unknown>;
    first ??= body;
    items.push(...(body[key] as T[]));
    cursor = body.nextCursor as string | null;
    if (!cursor) break;
  }
  return { items, first: first! };
}
