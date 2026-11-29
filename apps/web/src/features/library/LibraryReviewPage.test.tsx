import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReviewJudgmentItem, ReviewJudgmentList } from '@nyaai/shared';
import { api } from '@/shared/api/client';
import { LibraryReviewPage } from './LibraryReviewPage';

const judgment = (n: number): ReviewJudgmentItem => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  title: `Case ${n} v. State`,
  court: 'Supreme Court of India',
  decidedOn: '2000-01-01',
  status: 'provisional',
  rolesChecked: false,
  paragraphs: 10,
  origin: 'indian_kanoon',
  scanned: false,
  caseStatus: 'not_verified',
  maybeSame: false,
  note: null,
});
const counts = { todo: 3, done: 70, all: 73, removed: 1 };

function setup() {
  const list = vi.spyOn(api, 'reviewJudgments').mockImplementation(async (p): Promise<ReviewJudgmentList> => {
    if (p.cursor === 'c1') return { judgments: [judgment(3)], nextCursor: null, counts };
    return { judgments: [judgment(1), judgment(2)], nextCursor: 'c1', counts };
  });
  vi.spyOn(api, 'reviewJudgment').mockReturnValue(new Promise(() => {}));
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <LibraryReviewPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { list };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('judgments desk, paged by the server', () => {
  it('shows the tab counts the server sends, and the next page on "Show more"', async () => {
    const { list } = setup();
    const nav = screen.getByRole('navigation', { name: 'Judgments' });
    expect(await within(nav).findByText('Case 1 v. State')).toBeTruthy();
    expect(within(nav).getByRole('tab', { name: /To check\s*3/ })).toBeTruthy();
    expect(within(nav).getByRole('tab', { name: /Done\s*70/ })).toBeTruthy();
    expect(within(nav).getByText('Showing 2 of 3 judgments')).toBeTruthy();
    fireEvent.click(within(nav).getByRole('button', { name: 'Show more' }));
    expect(await within(nav).findByText('Case 3 v. State')).toBeTruthy();
    expect(list).toHaveBeenLastCalledWith({ tab: 'todo', q: '', cursor: 'c1' });
    expect(within(nav).queryByRole('button', { name: 'Show more' })).toBeNull();
  });

  it('asks the server for another tab, and for her words once she stops typing', async () => {
    const { list } = setup();
    await screen.findByText('Case 1 v. State');
    fireEvent.click(screen.getByRole('tab', { name: /Removed/ }));
    await waitFor(() => expect(list).toHaveBeenLastCalledWith({ tab: 'removed', q: '', cursor: null }));
    fireEvent.change(screen.getByLabelText('Find a judgment'), { target: { value: 'maneka' } });
    await waitFor(() => expect(list).toHaveBeenLastCalledWith({ tab: 'removed', q: 'maneka', cursor: null }));
  });
});
