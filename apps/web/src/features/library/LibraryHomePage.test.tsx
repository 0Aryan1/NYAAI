import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/shared/api/client';
import { LibraryHomePage } from './LibraryHomePage';

function Where() {
  const l = useLocation();
  return <p>at {l.pathname + l.search}</p>;
}

function setup(path: string) {
  vi.spyOn(api, 'libraryOverview').mockResolvedValue({
    judgments: { toCheck: 75, total: 77 },
    lawTexts: { toCheck: 18, withMissingSections: 0, total: 18 },
    stillLoading: 0,
    topics: { empty: 2, partial: 53, covered: 0 },
    gaps: { waiting: 6 },
    reports: { open: 0, overdue: 0 },
    mappings: { unsigned: 0 },
  });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/library" element={<LibraryHomePage />} />
          <Route path="/library/judgments" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('library home page', () => {
  it('links each desk with what waits there', async () => {
    setup('/library');
    const law = await screen.findByRole('link', { name: /Law texts/ });
    expect(law.getAttribute('href')).toBe('/library/law-texts');
    expect(law.textContent).toMatch(/18 of 18 to check/);
    expect(screen.getByRole('link', { name: /Topics/ }).textContent).toMatch(/0 covered, 53 partial, 2 empty/);
    expect(screen.getByRole('link', { name: /Wrong-fact reports/ }).textContent).toMatch(/No reports waiting/);
  });

  it('sends an old link to a judgment on to the judgments desk', async () => {
    setup('/library?judgment=abc');
    expect(await screen.findByText('at /library/judgments?judgment=abc')).toBeTruthy();
  });
});
