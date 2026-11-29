/**
 * One topic, opened from the coverage list: its names, the key sections that state its law, and its leading cases.
 * The editor renames it, links or unlinks sections and cases, and confirms cases. Her own links count as confirmed.
 */
import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { Check, ExternalLink, Pencil, Plus, X } from 'lucide-react';
import type { TopicCoverageItem } from '@nyaai/shared';
import { api, queryKeys } from '@/shared/api/client';
import { Button } from '@/shared/ui/button';
import { ConfirmInline } from '@/shared/ui/confirm-inline';
import { ErrorText } from '@/shared/ui/error-text';
import { Pill } from '@/shared/ui/pill';
import { parseAliases, stillNeeds } from './coverage';
import { JudgmentPicker } from './JudgmentPicker';
import { useDebounced } from '@/shared/hooks/useDebounced';

const field = 'w-full rounded-control border border-border bg-bg px-3 py-2 text-sm';
const sectionLabel = (n: string | null) => (n ? (/^\d/.test(n) ? `s. ${n}` : n) : 'whole text');

function Rename({ topic, onDone }: { topic: TopicCoverageItem; onDone: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState(topic.name);
  const [subject, setSubject] = useState(topic.subject);
  const [aliases, setAliases] = useState(topic.aliases.join(', '));
  const save = useMutation({
    mutationFn: () =>
      api.updateConcept(topic.conceptId, {
        name: name.trim(),
        subject: subject.trim(),
        aliases: parseAliases(aliases),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.topicCasesAll });
      void qc.invalidateQueries({ queryKey: queryKeys.exploreAll });
      onDone();
    },
  });
  return (
    <form
      className="space-y-3 rounded-control border border-border bg-bg p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim().length >= 2 && subject.trim().length >= 2) save.mutate();
      }}
    >
      <div className="grid gap-3 sm:grid-cols-[1fr_12rem]">
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} className={field} />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Subject</span>
          <input value={subject} onChange={(e) => setSubject(e.target.value)} className={field} />
        </label>
      </div>
      <label className="block text-sm">
        <span className="mb-1 block font-medium">Other names teachers use (separate with commas)</span>
        <input value={aliases} onChange={(e) => setAliases(e.target.value)} className={field} />
      </label>
      <ErrorText error={save.error} fallback="Not saved. Try again." />
      <div className="flex gap-2">
        <Button type="submit" size="sm" variant="primary" disabled={save.isPending}>
          Save
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function AddSection({ conceptId, onAdded }: { conceptId: string; onAdded: () => void }) {
  const [act, setAct] = useState<{ id: string; title: string } | null>(null);
  const [find, setFind] = useState('');
  const words = useDebounced(find.trim());
  // The Acts are found on the server by words in their name (the library is too large to list whole).
  const acts = useQuery({
    queryKey: queryKeys.lawTextSearch(words),
    queryFn: () => api.lawTexts({ tab: 'all', q: words, limit: 8 }),
    enabled: !act && words.length >= 2,
  });
  const [number, setNumber] = useState('');
  const text = useQuery({
    queryKey: queryKeys.lawText(act?.id ?? ''),
    queryFn: () => api.lawText(act!.id),
    enabled: !!act,
  });
  const wanted = number
    .trim()
    .replace(/^(s|section|art|article)\.?\s*/i, '')
    .toUpperCase();
  const match = wanted ? text.data?.sectionList.find((s) => (s.number ?? '').toUpperCase() === wanted) : undefined;
  const add = useMutation({
    mutationFn: () => api.addKeySection(conceptId, { sourceId: act!.id, section: wanted }),
    onSuccess: () => {
      setNumber('');
      onAdded();
    },
  });
  return (
    <div className="space-y-2 rounded-control border border-border bg-bg p-3">
      {act ? (
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <span className="font-medium">{act.title}</span>
          <Button size="sm" variant="ghost" onClick={() => setAct(null)}>
            Another Act
          </Button>
        </p>
      ) : (
        <>
          <label className="block text-sm">
            <span className="sr-only">Find the Act</span>
            <input
              value={find}
              onChange={(e) => setFind(e.target.value)}
              placeholder="Find the Act by name"
              className={field}
            />
          </label>
          {(acts.data?.lawTexts ?? []).length > 0 && (
            <ul className="divide-y divide-border rounded-control border border-border bg-surface">
              {acts.data!.lawTexts.map((t) => (
                <li key={t.id}>
                  <button
                    type="button"
                    onClick={() => setAct({ id: t.id, title: t.title })}
                    className="w-full px-3 py-2 text-left text-sm hover:bg-bg"
                  >
                    {t.title}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {words.length >= 2 && acts.isSuccess && acts.data.lawTexts.length === 0 && (
            <p className="text-xs text-muted">No law text in the library matches “{words}”. Add it on Law texts.</p>
          )}
        </>
      )}
      {act && (
        <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
          <label className="block text-sm">
            <span className="sr-only">Section number</span>
            <input
              value={number}
              onChange={(e) => setNumber(e.target.value)}
              placeholder="Section, e.g. 52"
              className={field}
            />
          </label>
          <Button size="sm" disabled={!match || add.isPending} onClick={() => add.mutate()}>
            <Plus className="size-4" aria-hidden />
            Add section
          </Button>
        </div>
      )}
      {act && wanted && text.isSuccess && (
        <p className="text-xs text-muted">{match ? match.title : `No section ${wanted} in this text.`}</p>
      )}
      <ErrorText error={add.error} fallback="Not added. Try again." />
    </div>
  );
}

function AddCase({ topic, onAdded }: { topic: TopicCoverageItem; onAdded: () => void }) {
  const linked = useMemo(() => new Set(topic.leadingCases.map((c) => c.sourceId)), [topic.leadingCases]);
  const add = useMutation({
    mutationFn: (sourceId: string) => api.addLeadingCase(topic.conceptId, sourceId),
    onSuccess: onAdded,
  });
  return (
    <div className="space-y-2 rounded-control border border-border bg-bg p-3">
      <JudgmentPicker
        label="Find a judgment in the library by name"
        action="Add as a leading case"
        exclude={linked}
        busy={add.isPending}
        onPick={(j) => add.mutate(j.id)}
      />
      <p className="text-xs text-muted">
        Not in the library? Add it on the{' '}
        <Link to="/library/judgments" className="text-accent hover:underline">
          Judgments
        </Link>{' '}
        page first (upload it), then link it here.
      </p>
      <ErrorText error={add.error} fallback="Not added. Try again." />
    </div>
  );
}

export function TopicPanel({ topic }: { topic: TopicCoverageItem }) {
  const qc = useQueryClient();
  const [renaming, setRenaming] = useState(false);
  const [adding, setAdding] = useState<'section' | 'case' | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: queryKeys.topicCasesAll });
    void qc.invalidateQueries({ queryKey: queryKeys.exploreAll });
  };
  const act = useMutation({
    mutationFn: async (a: { kind: 'unlinkSection' | 'confirm' | 'removeCase'; id: string }) => {
      if (a.kind === 'unlinkSection') await api.removeKeySection(topic.conceptId, a.id);
      else if (a.kind === 'confirm') await api.confirmTopicCase(topic.conceptId, a.id);
      else await api.removeTopicCase(topic.conceptId, a.id);
    },
    onSuccess: () => {
      setAsking(null);
      refresh();
    },
  });
  const needs = stillNeeds(topic);

  return (
    <div className="space-y-5 border-t border-border px-4 py-4">
      {renaming ? (
        <Rename topic={topic} onDone={() => setRenaming(false)} />
      ) : (
        <div className="flex flex-wrap items-start justify-between gap-2 text-sm">
          <p className="text-muted">
            {topic.aliases.length ? `Also called: ${topic.aliases.join(', ')}` : 'No other names.'}
          </p>
          <Button size="sm" variant="ghost" onClick={() => setRenaming(true)}>
            <Pencil className="size-4" aria-hidden />
            Rename
          </Button>
        </div>
      )}
      {needs.length > 0 && (
        <p className="rounded-control bg-flag-yellow-bg px-3 py-2 text-sm">
          Still needs {needs.join(' and ')}. Lectures and research on this topic rely on what is linked here.
        </p>
      )}
      <ErrorText error={act.error} fallback="Not saved. Try again." />

      <section aria-label="Key sections">
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">
          Key sections ({topic.keySections.length})
        </h3>
        {topic.keySections.length === 0 && <p className="text-sm text-muted">None linked.</p>}
        <ul className="space-y-1.5">
          {topic.keySections.map((s) => (
            <li key={s.chunkId ?? s.sourceId} className="flex flex-wrap items-center gap-2 text-sm">
              <span className="min-w-0 flex-1">
                <span className="font-medium">{s.lawText}</span> · {s.title || sectionLabel(s.number)}
              </span>
              {s.chunkId &&
                (asking === s.chunkId ? (
                  <ConfirmInline
                    question="Unlink this section from the topic?"
                    yes="Yes, unlink"
                    tone="danger"
                    busy={act.isPending}
                    onYes={() => act.mutate({ kind: 'unlinkSection', id: s.chunkId! })}
                    onCancel={() => setAsking(null)}
                  />
                ) : (
                  <Button size="sm" variant="ghost" onClick={() => setAsking(s.chunkId)}>
                    <X className="size-4" aria-hidden />
                    Unlink
                  </Button>
                ))}
            </li>
          ))}
        </ul>
        {adding === 'section' ? (
          <div className="mt-2">
            <AddSection conceptId={topic.conceptId} onAdded={refresh} />
          </div>
        ) : (
          <Button size="sm" variant="ghost" className="mt-2" onClick={() => setAdding('section')}>
            <Plus className="size-4" aria-hidden />
            Add a key section
          </Button>
        )}
      </section>

      <section aria-label="Leading cases">
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">
          Leading cases ({topic.leadingCases.length})
        </h3>
        {topic.leadingCases.length === 0 && <p className="text-sm text-muted">None linked.</p>}
        <ul className="space-y-1.5">
          {topic.leadingCases.map((c) => (
            <li key={c.sourceId} className="flex flex-wrap items-center gap-2 text-sm">
              <span className="min-w-0 flex-1">
                <span className="font-medium">{c.title}</span>
                {c.year && <span className="text-muted"> · {c.year}</span>}
                <Link
                  to={`/library/judgments?judgment=${c.sourceId}`}
                  className="ml-2 inline-flex items-center gap-1 text-xs text-accent hover:underline"
                >
                  Read it <ExternalLink className="size-3" aria-hidden />
                </Link>
              </span>
              {asking === c.sourceId ? (
                <ConfirmInline
                  question="Remove this case from the topic?"
                  yes="Yes, remove"
                  tone="danger"
                  busy={act.isPending}
                  onYes={() => act.mutate({ kind: 'removeCase', id: c.sourceId })}
                  onCancel={() => setAsking(null)}
                />
              ) : (
                <>
                  {c.confirmed ? (
                    <Pill tone="success" icon={<Check className="size-3" aria-hidden />}>
                      Confirmed
                    </Pill>
                  ) : (
                    <Button
                      size="sm"
                      disabled={act.isPending}
                      onClick={() => act.mutate({ kind: 'confirm', id: c.sourceId })}
                    >
                      <Check className="size-4" aria-hidden />
                      Confirm
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" onClick={() => setAsking(c.sourceId)}>
                    <X className="size-4" aria-hidden />
                    Remove
                  </Button>
                </>
              )}
            </li>
          ))}
        </ul>
        {adding === 'case' ? (
          <div className="mt-2">
            <AddCase topic={topic} onAdded={refresh} />
          </div>
        ) : (
          <Button size="sm" variant="ghost" className="mt-2" onClick={() => setAdding('case')}>
            <Plus className="size-4" aria-hidden />
            Add a leading case
          </Button>
        )}
      </section>
    </div>
  );
}
