/**
 * A paged list (keyset cursors, "Show more"): the first page loads with the screen, each "Show more" adds the next.
 * The screen gets the rows loaded so far, the first page's extras (the tab counts the server sends), and whether there
 * is more. A refetch (polling, a saved change) refetches the pages already shown, so nothing she has seen disappears.
 */
import { useInfiniteQuery, type QueryKey } from '@tanstack/react-query';
import { useMemo } from 'react';
import type { Paged } from '@/shared/api/paging';

export interface PagedList<T, P> {
  items: T[];
  /** The first page as it came, for its counts and other extras; undefined until it has loaded. */
  first: P | undefined;
  hasMore: boolean;
  showMore: () => void;
  loadingMore: boolean;
  /** Showing more failed (the rows already shown stay). */
  moreError: unknown;
  isLoading: boolean;
  isError: boolean;
  isSuccess: boolean;
  error: unknown;
  refetch: () => void;
}

export function usePagedList<P extends Paged, T>({
  queryKey,
  fetchPage,
  itemsOf,
  enabled = true,
  refetchInterval,
  refetchOnMount,
}: {
  queryKey: QueryKey;
  fetchPage: (cursor: string | null) => Promise<P>;
  itemsOf: (page: P) => T[];
  enabled?: boolean;
  /** Poll while something on the list is still changing (false otherwise). */
  refetchInterval?: (pages: P[] | undefined) => number | false;
  /** 'always': fetch again whenever the screen opens (a list another screen just added to). */
  refetchOnMount?: boolean | 'always';
}): PagedList<T, P> {
  const q = useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam }) => fetchPage(pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last: P) => last.nextCursor,
    enabled,
    refetchOnMount,
    refetchInterval: refetchInterval ? (query) => refetchInterval(query.state.data?.pages) : undefined,
  });
  const pages = q.data?.pages;
  const items = useMemo(() => (pages ?? []).flatMap(itemsOf), [pages, itemsOf]);
  return {
    items,
    first: pages?.[0],
    hasMore: !!q.hasNextPage,
    showMore: () => void q.fetchNextPage(),
    loadingMore: q.isFetchingNextPage,
    moreError: q.isFetchNextPageError ? q.error : null,
    isLoading: q.isLoading,
    isError: q.isError && !q.isFetchNextPageError,
    isSuccess: q.isSuccess,
    error: q.error,
    refetch: () => void q.refetch(),
  };
}
