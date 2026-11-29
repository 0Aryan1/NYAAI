/**
 * Cursor pagination for lists that grow (judgments, gaps, reports, research runs, notes): `?cursor=&limit=` in, and a
 * `nextCursor` out (null on the last page). The cursor is opaque to callers; today it carries an offset, so the
 * order of each list must be stable (each list sorts by a fixed key and its id).
 */
import { z } from 'zod';
import { AppError } from '../errors.ts';

export interface Page {
  limit: number;
  offset: number;
}

const encode = (offset: number) => Buffer.from(JSON.stringify({ o: offset })).toString('base64url');

function decode(cursor: string): number {
  try {
    const o = (JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { o?: unknown }).o;
    if (typeof o === 'number' && Number.isInteger(o) && o >= 0) return o;
  } catch {
    /* fall through to the error below */
  }
  throw new AppError('VALIDATION_FAILED', 'That page link is not valid. Reload the list.');
}

/** Reads `cursor` and `limit` from a query string. */
export function pageFrom(query: unknown, limits: { default: number; max: number }): Page {
  const q = z
    .object({
      cursor: z.string().max(200).optional(),
      limit: z.coerce.number().int().min(1).max(limits.max).optional(),
    })
    .catch({})
    .parse(query);
  return { limit: q.limit ?? limits.default, offset: q.cursor ? decode(q.cursor) : 0 };
}

/**
 * The SQL tail for one page: one row more than asked, to know whether a next page exists. `n` is the first free
 * parameter number; use the rows with `pageOf`.
 */
export function pageSql(page: Page, n: number): { sql: string; params: number[] } {
  return { sql: ` limit $${n} offset $${n + 1}`, params: [page.limit + 1, page.offset] };
}

/** The rows of this page, and the cursor of the next one (null when this is the last). */
export function pageOf<T>(rows: T[], page: Page): { rows: T[]; nextCursor: string | null } {
  return {
    rows: rows.slice(0, page.limit),
    nextCursor: rows.length > page.limit ? encode(page.offset + page.limit) : null,
  };
}

/* ---------------------------------------------------------------------------------------------------------------
 * Keyset pages (every list moves to these; the offset helpers above go once nothing uses them).
 * A list names its order as sort keys, each a non-null SQL expression and a direction, ending in a unique id. A page
 * asks for the rows after the last row's key values, so it costs the same at row 50 and row 50,000 (with an index
 * that matches the order), and a row added between two pages never repeats or shifts one.
 * The key values travel as text (`k0, k1, …` in each row) so timestamps keep their microseconds; Postgres reads each
 * one back as the type of the expression it is compared with.
 * ------------------------------------------------------------------------------------------------------------- */

export interface SortKey {
  /** A non-null SQL expression on the list's rows (wrap a nullable column in coalesce). */
  expr: string;
  dir: 'asc' | 'desc';
}

export interface KeysetPage {
  limit: number;
  /** The last row's key values (as text) of the page before, or null for the first page. */
  after: (string | number)[] | null;
}

const CursorValues = z
  .array(z.union([z.string().max(1000), z.number()]))
  .min(1)
  .max(8);

/** Reads `cursor` and `limit` from a query string (a bad cursor is refused; a bad limit falls back to the default). */
export function keysetFrom(query: unknown, limits: { default: number; max: number }): KeysetPage {
  const q = z
    .object({ cursor: z.string().max(4000).optional(), limit: z.unknown().optional() })
    .catch({})
    .parse(query);
  const limit = z.coerce
    .number()
    .int()
    .min(1)
    .max(limits.max)
    .catch(limits.default)
    .parse(q.limit ?? limits.default);
  if (!q.cursor) return { limit, after: null };
  try {
    const v = (JSON.parse(Buffer.from(q.cursor, 'base64url').toString('utf8')) as { k?: unknown }).k;
    return { limit, after: CursorValues.parse(v) };
  } catch {
    throw new AppError('VALIDATION_FAILED', 'That page link is not valid. Reload the list.');
  }
}

/** `, (expr)::text as k0, …`: the sort values each row carries, to make the next cursor from. */
export function keyColumns(order: SortKey[]): string {
  return order.map((k, i) => `, (${k.expr})::text as k${i}`).join('');
}

/**
 * The condition "comes after the last row", to AND into the list's WHERE (true on the first page), and the tail
 * (order and limit: one row more than asked, to know whether a next page exists). `n` is the first free parameter.
 * For keys a↑ b↓ id↑ it is: a > $a or (a = $a and (b < $b or (b = $b and id > $id))).
 */
export function keysetSql(
  order: SortKey[],
  page: KeysetPage,
  n: number,
): { where: string; tail: string; params: unknown[] } {
  const params: unknown[] = [];
  let where = 'true';
  if (page.after) {
    if (page.after.length !== order.length)
      throw new AppError('VALIDATION_FAILED', 'That page link is not valid. Reload the list.');
    params.push(...page.after);
    const p = (i: number) => `$${n + i}`;
    where = order.reduceRight((rest, k, i) => {
      const cmp = `(${k.expr}) ${k.dir === 'asc' ? '>' : '<'} ${p(i)}`;
      return rest ? `(${cmp} or ((${k.expr}) = ${p(i)} and ${rest}))` : `(${cmp})`;
    }, '');
  }
  params.push(page.limit + 1);
  const order_by = order.map((k) => `${k.expr} ${k.dir}`).join(', ');
  return { where, tail: ` order by ${order_by} limit $${n + params.length - 1}`, params };
}

/** The rows of this page, and the next page's cursor (null on the last page), from each row's `k0, k1, …`. */
export function keysetOf<T extends object>(
  rows: T[],
  page: KeysetPage,
  order: SortKey[],
): { rows: T[]; nextCursor: string | null } {
  const shown = rows.slice(0, page.limit);
  const last = shown.at(-1) as Record<string, unknown> | undefined;
  if (rows.length <= page.limit || !last) return { rows: shown, nextCursor: null };
  const k = order.map((_, i) => String(last[`k${i}`]));
  return { rows: shown, nextCursor: Buffer.from(JSON.stringify({ k })).toString('base64url') };
}
