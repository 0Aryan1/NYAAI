import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TeacherNote } from '@nyaai/shared';
import { api } from '@/shared/api/client';
import { NotesPage } from './NotesPage';

const note = (n: number): TeacherNote => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  title: `Note ${n}`,
  fileName: `note-${n}.docx`,
  status: 'ready',
  sections: 3,
  error: null,
  uploadedAt: '2026-11-01T10:00:00.000Z',
  replaces: null,
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('My notes, paged by the server', () => {
  it('shows her newest notes, and older ones on "Show more"', async () => {
    const list = vi
      .spyOn(api, 'notes')
      .mockImplementation(async (cursor) =>
        cursor === 'c1' ? { notes: [note(1)], nextCursor: null } : { notes: [note(3), note(2)], nextCursor: 'c1' },
      );
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <NotesPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByText('Note 3')).toBeTruthy();
    expect(screen.queryByText('Note 1')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    expect(await screen.findByText('Note 1')).toBeTruthy();
    expect(list).toHaveBeenLastCalledWith('c1');
  });
});
