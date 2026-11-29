/**
 * Paged lists, the client side of the keyset convention (docs/api.md, "Lists"): every list answers one page and the
 * next page's cursor; the screen shows what has loaded and a "Show more" button while there is more. These helpers
 * build a list's query string and change one item inside the pages already loaded.
 */
import type { InfiniteData } from '@tanstack/react-query';

/** A path with its query string: empty values are left out, so `?q=` is never sent blank. */
export function withQuery(path: string, params: Record<string, string | number | null | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') q.set(k, String(v));
  const s = q.toString();
  return s ? `${path}?${s}` : path;
}

/** One page of any list: its rows (under the list's own name) and the next page's cursor. */
export interface Paged {
  nextCursor: string | null;
}

/**
 * Changes every loaded page of a list, keeping the cursors: for a saved change to one row (a gap closed, a report
 * answered) without refetching the pages, which could move rows under her pointer.
 */
export function mapPages<P extends Paged>(
  data: InfiniteData<P, string | null> | undefined,
  change: (page: P, index: number) => P,
): InfiniteData<P, string | null> | undefined {
  return data && { ...data, pages: data.pages.map(change) };
}
