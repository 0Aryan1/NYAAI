import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LawText, LawTextItem } from '@nyaai/shared';
import { api } from '@/shared/api/client';
import { LawTextsPage } from './LawTextsPage';

const hsa: LawTextItem = {
  id: '44444444-4444-4444-8444-444444444444',
  type: 'act',
  title: 'The Hindu Succession Act, 1956',
  actName: 'Hindu Succession Act',
  actYear: 1956,
  origin: 'india_code',
  status: 'provisional',
  sections: 23,
  missingSections: [7, 8, 9, 10, 11, 12, 13, 14],
  checked: false,
  loadedByLookup: true,
  fetchedAt: '2026-11-29T08:00:00.000Z',
  note: null,
};
const detail: LawText = {
  ...hsa,
  url: 'https://indiacode.nic.in/hsa.pdf',
  sectionList: [
    {
      chunkId: '55555555-5555-4555-8555-555555555555',
      number: '6',
      title: 's. 6 Devolution of interest in coparcenary property',
      chapter: 'Chapter II: Intestate succession',
      repealed: false,
      text: '6. Devolution of interest in coparcenary property.—(1) …',
    },
  ],
};

function setup() {
  vi.spyOn(api, 'lawTexts').mockResolvedValue({
    lawTexts: [hsa],
    nextCursor: null,
    counts: { todo: 1, done: 17, all: 18, removed: 0 },
  });
  vi.spyOn(api, 'lawText').mockResolvedValue(detail);
  const approve = vi.spyOn(api, 'approveLawText').mockResolvedValue(undefined);
  const retire = vi.spyOn(api, 'retireSource').mockResolvedValue(undefined);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <LawTextsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { approve, retire };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('law texts desk', () => {
  it('lists the Act to check, warns about its missing sections and shows its sections', async () => {
    setup();
    expect(await screen.findByRole('heading', { name: hsa.title })).toBeTruthy();
    expect(screen.getByText(/Still to do: approval · 8 missing/)).toBeTruthy();
    expect(screen.getByRole('heading', { name: /8 sections are missing: 7–14/ })).toBeTruthy();
    expect(screen.getByRole('link', { name: /Open the original/ }).getAttribute('href')).toBe(detail.url);
    fireEvent.click(screen.getByRole('button', { name: /Devolution of interest/ }));
    expect(screen.getByText(/6\. Devolution of interest in coparcenary property\.—\(1\)/)).toBeTruthy();
  });

  it('approves the text', async () => {
    const { approve } = setup();
    fireEvent.click(await screen.findByRole('button', { name: /Approve this text/ }));
    await waitFor(() => expect(approve).toHaveBeenCalledWith(hsa.id, expect.anything()));
  });

  it('asks why before removing it', async () => {
    const { retire } = setup();
    fireEvent.click(await screen.findByRole('button', { name: /Remove from the library/ }));
    fireEvent.click(screen.getByRole('button', { name: /Yes, remove it/ }));
    expect(screen.getByRole('alert').textContent).toMatch(/Write a few words/);
    expect(retire).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/Why\?/), { target: { value: 'Wrong edition' } });
    fireEvent.click(screen.getByRole('button', { name: /Yes, remove it/ }));
    await waitFor(() =>
      expect(retire).toHaveBeenCalledWith({ id: hsa.id, reason: 'Wrong edition' }, expect.anything()),
    );
  });
});
