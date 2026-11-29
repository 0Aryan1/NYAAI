import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { usePagedList } from './usePagedList';

type Page = { rows: number[]; nextCursor: string | null; counts?: { all: number } };
const itemsOf = (p: Page) => p.rows;

function wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      {children}
    </QueryClientProvider>
  );
}

describe('usePagedList', () => {
  it('loads the first page, then each next page on "show more", until there is no more', async () => {
    const fetchPage = vi.fn(async (cursor: string | null): Promise<Page> =>
      cursor === null ? { rows: [1, 2], nextCursor: 'c1', counts: { all: 3 } } : { rows: [3], nextCursor: null },
    );
    const { result } = renderHook(() => usePagedList({ queryKey: ['t'], fetchPage, itemsOf }), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.items).toEqual([1, 2]);
    expect(result.current.first?.counts).toEqual({ all: 3 });
    expect(result.current.hasMore).toBe(true);
    act(() => result.current.showMore());
    await waitFor(() => expect(result.current.items).toEqual([1, 2, 3]));
    expect(result.current.hasMore).toBe(false);
    expect(fetchPage.mock.calls.map((c) => c[0])).toEqual([null, 'c1']);
  });

  it('keeps the rows shown when showing more fails', async () => {
    const fetchPage = async (cursor: string | null): Promise<Page> => {
      if (cursor) throw new Error('offline');
      return { rows: [1], nextCursor: 'c1' };
    };
    const { result } = renderHook(() => usePagedList({ queryKey: ['u'], fetchPage, itemsOf }), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    act(() => result.current.showMore());
    await waitFor(() => expect(result.current.moreError).toBeTruthy());
    expect(result.current.items).toEqual([1]);
    expect(result.current.isError).toBe(false);
  });
});
