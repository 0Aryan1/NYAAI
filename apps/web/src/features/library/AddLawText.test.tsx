import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { IndiaCodeCandidate } from '@nyaai/shared';
import { api } from '@/shared/api/client';
import { AddLawText } from './AddLawText';

const fresh: IndiaCodeCandidate = {
  itemId: '66666666-6666-4666-8666-666666666666',
  title: 'The Hindu Marriage Act, 1955',
  year: 1955,
  actNumber: '25',
  repealed: false,
  pageUrl: 'https://indiacode.gov.in/handle/1',
  held: null,
};
const held: IndiaCodeCandidate = {
  ...fresh,
  itemId: '77777777-7777-4777-8777-777777777777',
  title: 'The Hindu Succession Act, 1956',
  year: 1956,
  held: { id: '44444444-4444-4444-8444-444444444444', title: 'The Hindu Succession Act, 1956', status: 'live' },
};

function setup() {
  const find = vi.spyOn(api, 'indiaCode').mockResolvedValue({ candidates: [fresh, held] });
  const add = vi
    .spyOn(api, 'addFromIndiaCode')
    .mockResolvedValue({ sourceId: '88888888-8888-4888-8888-888888888888', jobId: 'job-1' });
  const create = vi
    .spyOn(api, 'createSource')
    .mockResolvedValue({ sourceId: '99999999-9999-4999-8999-999999999999', jobId: 'job-2' });
  const onAdded = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <AddLawText onAdded={onAdded} />
    </QueryClientProvider>,
  );
  return { find, add, create, onAdded };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('add a law text', () => {
  it('finds Acts on India Code by name, loads a new one, and opens one already held', async () => {
    const { find, add, onAdded } = setup();
    fireEvent.change(screen.getByLabelText('Name of the Act'), { target: { value: 'Hindu' } });
    fireEvent.click(screen.getByRole('button', { name: /Find/ }));
    expect(await screen.findByText(fresh.title)).toBeTruthy();
    expect(find).toHaveBeenCalledWith('Hindu');
    fireEvent.click(screen.getByRole('button', { name: 'Load it' }));
    await waitFor(() => expect(add).toHaveBeenCalledWith({ itemId: fresh.itemId, title: fresh.title, year: 1955 }));
    await waitFor(() => expect(onAdded).toHaveBeenCalledWith('88888888-8888-4888-8888-888888888888'));
    fireEvent.click(screen.getByRole('button', { name: /In the library: open it/ }));
    expect(onAdded).toHaveBeenLastCalledWith(held.held!.id);
  });

  it('loads a pasted link once it has a link, a title and a short name', async () => {
    const { create, onAdded } = setup();
    fireEvent.click(screen.getByRole('tab', { name: 'Paste a link' }));
    const load = screen.getByRole('button', { name: 'Load it' });
    expect((load as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Link to the official copy/), {
      target: { value: 'https://egazette.gov.in/act.pdf' },
    });
    fireEvent.change(screen.getByLabelText(/It is/), { target: { value: 'act' } });
    fireEvent.change(screen.getByLabelText(/^From/), { target: { value: 'egazette' } });
    fireEvent.change(screen.getByLabelText(/Full title/), { target: { value: 'The Mediation Act, 2023' } });
    fireEvent.change(screen.getByLabelText(/Short name/), { target: { value: 'Mediation Act' } });
    fireEvent.change(screen.getByLabelText(/Year/), { target: { value: '2023' } });
    fireEvent.click(load);
    await waitFor(() =>
      expect(create).toHaveBeenCalledWith(
        {
          url: 'https://egazette.gov.in/act.pdf',
          type: 'act',
          origin: 'egazette',
          title: 'The Mediation Act, 2023',
          actName: 'Mediation Act',
          actYear: 2023,
        },
        expect.anything(),
      ),
    );
    await waitFor(() => expect(onAdded).toHaveBeenCalledWith('99999999-9999-4999-8999-999999999999'));
  });
});
