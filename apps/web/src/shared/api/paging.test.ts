import { describe, expect, it } from 'vitest';
import { mapPages, withQuery } from './paging';

describe('paged list helpers', () => {
  it('builds a query string without blank values', () => {
    expect(withQuery('/library/judgments', { tab: 'todo', q: '', cursor: null, limit: 50 })).toBe(
      '/library/judgments?tab=todo&limit=50',
    );
    expect(withQuery('/notes', {})).toBe('/notes');
    expect(withQuery('/x', { q: 'lis pendens & co' })).toBe('/x?q=lis+pendens+%26+co');
  });

  it('changes rows inside every loaded page, keeping each page and its cursor', () => {
    const data = {
      pages: [
        { rows: [1, 2], nextCursor: 'c1' },
        { rows: [3], nextCursor: null },
      ],
      pageParams: [null, 'c1'],
    };
    const next = mapPages(data, (p) => ({ ...p, rows: p.rows.map((r) => r * 10) }));
    expect(next).toEqual({
      pages: [
        { rows: [10, 20], nextCursor: 'c1' },
        { rows: [30], nextCursor: null },
      ],
      pageParams: [null, 'c1'],
    });
    expect(mapPages(undefined, (p) => p)).toBeUndefined();
  });
});
