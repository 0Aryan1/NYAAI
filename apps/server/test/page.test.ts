/** Paged lists (lib/page.ts): the offset pages still in use, and the keyset pages every list moves to. */
import { describe, expect, it } from 'vitest';
import { keysetFrom, keysetOf, keysetSql, pageFrom, pageOf, pageSql, type SortKey } from '../src/lib/page.ts';

describe('paged lists', () => {
  it('reads the defaults, a limit, and a cursor from the next page', () => {
    expect(pageFrom({}, { default: 200, max: 500 })).toEqual({ limit: 200, offset: 0 });
    expect(pageFrom({ limit: '2' }, { default: 200, max: 500 })).toEqual({ limit: 2, offset: 0 });
    const first = pageOf(['a', 'b', 'c'], { limit: 2, offset: 0 }); // 3 rows fetched for a page of 2: there is more
    expect(first.rows).toEqual(['a', 'b']);
    expect(first.nextCursor).toEqual(expect.any(String));
    expect(pageFrom({ cursor: first.nextCursor, limit: '2' }, { default: 200, max: 500 })).toEqual({
      limit: 2,
      offset: 2,
    });
    expect(pageOf(['c'], { limit: 2, offset: 2 }).nextCursor).toBeNull(); // the last page
  });

  it('asks the database for one row more than the page, after the free parameter numbers', () => {
    expect(pageSql({ limit: 50, offset: 100 }, 3)).toEqual({ sql: ' limit $3 offset $4', params: [51, 100] });
  });

  it('a limit over the maximum falls back to the default; a cursor that is not ours is refused', () => {
    expect(pageFrom({ limit: '9999' }, { default: 200, max: 500 })).toEqual({ limit: 200, offset: 0 });
    expect(() => pageFrom({ cursor: 'not-a-cursor' }, { default: 200, max: 500 })).toThrow(/page link is not valid/);
  });
});

const order: SortKey[] = [
  { expr: 'a', dir: 'asc' },
  { expr: 'b', dir: 'desc' },
  { expr: 'id', dir: 'asc' },
];
const cursorOf = (k: unknown) => Buffer.from(JSON.stringify({ k })).toString('base64url');

describe('keyset pages', () => {
  it('reads the limit within bounds, and the first page has no cursor', () => {
    expect(keysetFrom({}, { default: 50, max: 100 })).toEqual({ limit: 50, after: null });
    expect(keysetFrom({ limit: '20' }, { default: 50, max: 100 })).toEqual({ limit: 20, after: null });
    expect(keysetFrom({ limit: '500' }, { default: 50, max: 100 }).limit).toBe(50);
    expect(keysetFrom({ limit: 'x' }, { default: 50, max: 100 }).limit).toBe(50);
  });

  it('refuses a cursor that is not one of ours', () => {
    for (const cursor of ['not-base64-json', cursorOf('x'), cursorOf([]), cursorOf([{ a: 1 }])])
      expect(() => keysetFrom({ cursor }, { default: 50, max: 100 })).toThrow(/page link is not valid/);
  });

  it('builds "after the last row" for mixed directions, and the order and limit', () => {
    const first = keysetSql(order, { limit: 2, after: null }, 3);
    expect(first).toEqual({ where: 'true', tail: ' order by a asc, b desc, id asc limit $3', params: [3] });
    const next = keysetSql(order, { limit: 2, after: ['x', '5', 'id-9'] }, 3);
    expect(next.where).toBe('((a) > $3 or ((a) = $3 and ((b) < $4 or ((b) = $4 and ((id) > $5)))))');
    expect(next.tail).toBe(' order by a asc, b desc, id asc limit $6');
    expect(next.params).toEqual(['x', '5', 'id-9', 3]);
    expect(() => keysetSql(order, { limit: 2, after: ['x'] }, 1)).toThrow(/page link is not valid/);
  });

  it('cuts the extra row and makes the next cursor from the last row shown', () => {
    const rows = [
      { id: 1, k0: 'a', k1: '9', k2: '1' },
      { id: 2, k0: 'a', k1: '8', k2: '2' },
      { id: 3, k0: 'b', k1: '9', k2: '3' },
    ];
    const page = keysetOf(rows, { limit: 2, after: null }, order);
    expect(page.rows.map((r) => r.id)).toEqual([1, 2]);
    expect(keysetFrom({ cursor: page.nextCursor }, { default: 50, max: 100 }).after).toEqual(['a', '8', '2']);
    expect(keysetOf(rows.slice(0, 2), { limit: 2, after: null }, order).nextCursor).toBeNull();
  });
});
