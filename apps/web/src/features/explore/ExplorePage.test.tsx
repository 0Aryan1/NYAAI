import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ConceptList } from '@nyaai/shared';
import { api } from '@/shared/api/client';
import { ExplorePage } from './ExplorePage';

const topic = (n: number, subject: string): ConceptList['concepts'][number] => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  name: `Topic ${n}`,
  subject,
  aliases: [],
  keySections: 1,
  leadingCases: 0,
});

function setup() {
  const list = vi.spyOn(api, 'exploreConcepts').mockImplementation(async (q, cursor) => {
    if (q) return { concepts: [topic(9, 'Property')], nextCursor: null };
    if (cursor === 'c1') return { concepts: [topic(3, 'Property')], nextCursor: null };
    return { concepts: [topic(1, 'ADR'), topic(2, 'Property')], nextCursor: 'c1' };
  });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <ExplorePage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { list };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Explore topics, paged by the server', () => {
  it('shows the topics by subject, and the next page on "Show more"', async () => {
    const { list } = setup();
    expect(await screen.findByText('Topic 1')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'ADR' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Property' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    expect(await screen.findByText('Topic 3')).toBeTruthy();
    expect(list).toHaveBeenLastCalledWith(undefined, 'c1');
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
  });

  it('asks the server for her words once she stops typing', async () => {
    const { list } = setup();
    await screen.findByText('Topic 1');
    fireEvent.change(screen.getByLabelText('Find a topic'), { target: { value: 'lis pendens' } });
    expect(await screen.findByText('Topic 9')).toBeTruthy();
    await waitFor(() => expect(list).toHaveBeenLastCalledWith('lis pendens', null));
  });
});
