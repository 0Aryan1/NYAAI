import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TopicCoverage as Coverage } from '@nyaai/shared';
import { api } from '@/shared/api/client';
import { TopicCoverage } from './TopicCoverage';

const ACT = '44444444-4444-4444-8444-444444444444';
const LIS = '11111111-1111-4111-8111-111111111111';
const coverage: Coverage = {
  nextCursor: null,
  counts: { empty: 1, partial: 1, covered: 0 },
  subjects: [
    { subject: 'Property', topics: 1 },
    { subject: 'Torts', topics: 1 },
  ],
  topics: [
    {
      conceptId: '22222222-2222-4222-8222-222222222222',
      name: 'Damages (tort)',
      subject: 'Torts',
      aliases: [],
      keySections: [],
      leadingCases: [],
    },
    {
      conceptId: LIS,
      name: 'Lis pendens',
      subject: 'Property',
      aliases: ['pending suit'],
      keySections: [
        { chunkId: null, sourceId: ACT, lawText: 'Transfer of Property Act', number: '52', title: 's. 52 Lis pendens' },
      ],
      leadingCases: [],
    },
  ],
};

function setup() {
  // As the server: one topic when asked by id, the page otherwise.
  vi.spyOn(api, 'topicCoverage').mockImplementation(async (p = {}) =>
    p.id ? { ...coverage, topics: coverage.topics.filter((t) => t.conceptId === p.id) } : coverage,
  );
  vi.spyOn(api, 'lawTexts').mockResolvedValue({
    lawTexts: [],
    nextCursor: null,
    counts: { todo: 0, done: 0, all: 0, removed: 0 },
  });
  vi.spyOn(api, 'reviewJudgments').mockResolvedValue({
    nextCursor: null,
    counts: { todo: 1, done: 0, all: 1, removed: 0 },
    judgments: [
      {
        id: '55555555-5555-4555-8555-555555555555',
        title: 'Jayaram Mudaliar v. Ayyaswami',
        court: 'Supreme Court of India',
        decidedOn: '1972-09-25',
        status: 'live',
        rolesChecked: true,
        paragraphs: 40,
        origin: 'court_site',
        scanned: false,
        caseStatus: 'not_verified',
        maybeSame: false,
        note: null,
      },
    ],
  });
  const create = vi
    .spyOn(api, 'createConcept')
    .mockResolvedValue({ conceptId: '33333333-3333-4333-8333-333333333333' });
  const addCase = vi.spyOn(api, 'addLeadingCase').mockResolvedValue(undefined);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <TopicCoverage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { create, addCase };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('topic coverage for the editor', () => {
  it('lists the topics in the order the server sends (weakest first), with rating, needs and totals', async () => {
    setup();
    const rows = await screen.findAllByRole('listitem');
    expect(rows[0]!.textContent).toMatch(/Damages \(tort\).*Needs a key section and a leading case.*Empty/);
    expect(rows[1]!.textContent).toMatch(/Lis pendens.*1 key section · 0 leading cases.*Needs a leading case.*Partial/);
    expect(screen.getByText('0 covered')).toBeTruthy();
    expect(screen.getByText(/1 partial · 1 empty/)).toBeTruthy();
  });

  it('opens a topic and links a judgment from the library as a leading case', async () => {
    const { addCase } = setup();
    fireEvent.click(await screen.findByRole('button', { name: /Lis pendens/ }));
    expect(screen.getByText(/Also called: pending suit/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Add a leading case/ }));
    fireEvent.change(screen.getByLabelText(/Find a judgment in the library/), { target: { value: 'jayaram' } });
    const found = await screen.findByText(/Jayaram Mudaliar v. Ayyaswami/);
    fireEvent.click(within(found.closest('li')!).getByRole('button', { name: 'Add as a leading case' }));
    await waitFor(() => expect(addCase).toHaveBeenCalledWith(LIS, '55555555-5555-4555-8555-555555555555'));
  });

  it('adds a new topic with its subject and other names', async () => {
    const { create } = setup();
    fireEvent.click(await screen.findByRole('button', { name: /New topic/ }));
    const form = screen.getByRole('form', { name: 'New topic' });
    fireEvent.change(within(form).getByLabelText('Topic name'), { target: { value: 'Part performance' } });
    fireEvent.change(within(form).getByLabelText('Subject'), { target: { value: 'Property' } });
    fireEvent.change(within(form).getByLabelText(/Other names/), { target: { value: 's. 53A, part-performance' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Add the topic' }));
    await waitFor(() =>
      expect(create).toHaveBeenCalledWith({
        name: 'Part performance',
        subject: 'Property',
        aliases: ['s. 53A', 'part-performance'],
      }),
    );
  });
});
