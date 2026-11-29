/**
 * How well the library covers each topic (LIB-1): every topic, weakest first, rated Empty, Partial or Covered, with
 * totals per subject. Opening a topic lets the editor rename it and link its key sections and leading cases; she can
 * also add a topic the list lacks.
 */
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, Plus, Search } from 'lucide-react';
import type { TopicCoverage as Coverage, TopicCoverageItem } from '@nyaai/shared';
import { api, queryKeys } from '@/shared/api/client';
import { cn } from '@/shared/lib/utils';
import { Button } from '@/shared/ui/button';
import { ErrorText } from '@/shared/ui/error-text';
import { Pill } from '@/shared/ui/pill';
import { EmptyState, ListSkeleton, LoadError } from '@/shared/ui/states';
import { Tabs } from '@/shared/ui/tabs';
import { parseAliases, rating, RATING_LABEL, stillNeeds, type Rating } from './coverage';
import { TopicPanel } from './TopicPanel';
import { usePagedList } from '@/shared/hooks/usePagedList';
import { useDebounced } from '@/shared/hooks/useDebounced';
import { ShowMore } from '@/shared/ui/show-more';

const topicsOf = (p: Coverage) => p.topics;

const TONE: Record<Rating, 'yellow' | 'grey' | 'success'> = { empty: 'yellow', partial: 'grey', covered: 'success' };
const field = 'w-full rounded-control border border-border bg-bg px-3 py-2 text-sm';

function NewTopic({ subjects, onCreated }: { subjects: string[]; onCreated: (id: string) => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [subject, setSubject] = useState(subjects[0] ?? '');
  const [aliases, setAliases] = useState('');
  const create = useMutation({
    mutationFn: () => api.createConcept({ name: name.trim(), subject: subject.trim(), aliases: parseAliases(aliases) }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: queryKeys.topicCasesAll });
      void qc.invalidateQueries({ queryKey: queryKeys.exploreAll });
      onCreated(r.conceptId);
    },
  });
  return (
    <form
      aria-label="New topic"
      className="space-y-3 rounded-card border border-border bg-surface p-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim().length >= 2 && subject.trim().length >= 2) create.mutate();
      }}
    >
      <div className="grid gap-3 sm:grid-cols-[1fr_12rem]">
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Topic name</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="For example: Part performance"
            className={field}
          />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Subject</span>
          <input value={subject} onChange={(e) => setSubject(e.target.value)} list="topic-subjects" className={field} />
          <datalist id="topic-subjects">
            {subjects.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
        </label>
      </div>
      <label className="block text-sm">
        <span className="mb-1 block font-medium">Other names teachers use (optional, separate with commas)</span>
        <input
          value={aliases}
          onChange={(e) => setAliases(e.target.value)}
          placeholder="For example: s. 53A, doctrine of part performance"
          className={field}
        />
      </label>
      <ErrorText error={create.error} fallback="Not added. Try again." />
      <Button
        type="submit"
        variant="primary"
        size="sm"
        disabled={create.isPending || name.trim().length < 2 || subject.trim().length < 2}
      >
        Add the topic
      </Button>
    </form>
  );
}

function TopicRow({ topic, open, onToggle }: { topic: TopicCoverageItem; open: boolean; onToggle: () => void }) {
  const r = rating(topic);
  const confirmed = topic.leadingCases.filter((c) => c.confirmed).length;
  return (
    <li className="rounded-card border border-border bg-surface">
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="flex w-full flex-wrap items-center gap-3 px-4 py-3 text-left"
      >
        <span className="min-w-0 flex-1">
          <span className="block font-medium">{topic.name}</span>
          <span className="mt-0.5 block text-xs text-muted">
            {topic.subject} · {topic.keySections.length} key section{topic.keySections.length === 1 ? '' : 's'} ·{' '}
            {topic.leadingCases.length} leading case{topic.leadingCases.length === 1 ? '' : 's'}
            {topic.leadingCases.length > 0 && `, ${confirmed} confirmed`}
          </span>
          {r !== 'covered' && (
            <span className="mt-0.5 block text-xs text-flag-yellow">Needs {stillNeeds(topic).join(' and ')}</span>
          )}
        </span>
        <Pill tone={TONE[r]}>{RATING_LABEL[r]}</Pill>
        <ChevronDown className={cn('size-4 text-muted transition-transform', open && 'rotate-180')} aria-hidden />
      </button>
      {open && <TopicPanel topic={topic} />}
    </li>
  );
}

/**
 * The topics of one subject and search, as the server pages them (weakest first). The order she first saw is kept
 * while she works: a topic she improves does not jump away, and the open one is fetched on its own so its panel is
 * always current. A new subject or search starts afresh (the parent gives this a new key).
 */
function CoverageList({
  subject,
  words,
  open,
  setOpen,
}: {
  subject: string;
  words: string;
  open: string | null;
  setOpen: (f: (o: string | null) => string | null) => void;
}) {
  const list = usePagedList({
    queryKey: queryKeys.topicCoverage(subject, words),
    fetchPage: (cursor) =>
      api.topicCoverage({ subject: subject === 'all' ? undefined : subject, q: words || undefined, cursor }),
    itemsOf: topicsOf,
  });
  const openTopic = useQuery({
    queryKey: queryKeys.topicCoverageOne(open ?? ''),
    queryFn: () => api.topicCoverage({ id: open! }),
    enabled: !!open,
  });
  // Every topic seen, in the order first seen, with its latest copy.
  const [seen, setSeen] = useState<{ order: string[]; byId: Map<string, TopicCoverageItem> }>({
    order: [],
    byId: new Map(),
  });
  useEffect(() => {
    setSeen((prev) => {
      const byId = new Map(prev.byId);
      const order = [...prev.order];
      for (const t of list.items) {
        if (!byId.has(t.conceptId)) order.push(t.conceptId);
        byId.set(t.conceptId, t);
      }
      return { order, byId };
    });
  }, [list.items]);
  const fresh = openTopic.data?.topics[0];
  const shown = (seen.order.length ? seen.order : list.items.map((t) => t.conceptId)).flatMap((id) => {
    const t = id === fresh?.conceptId ? fresh : (seen.byId.get(id) ?? list.items.find((x) => x.conceptId === id));
    return t ? [t] : [];
  });

  if (list.isLoading) return <ListSkeleton rows={5} label="Loading the topics" />;
  if (list.isError) return <LoadError what="The topics" onRetry={list.refetch} />;
  if (!shown.length) return <EmptyState title="No topics here">Try another subject or fewer words.</EmptyState>;
  return (
    <>
      <ul className="space-y-2">
        {shown.map((t) => (
          <TopicRow
            key={t.conceptId}
            topic={t}
            open={open === t.conceptId}
            onToggle={() => setOpen((o) => (o === t.conceptId ? null : t.conceptId))}
          />
        ))}
      </ul>
      <ShowMore
        shown={list.items.length}
        total={list.first ? list.first.counts.empty + list.first.counts.partial + list.first.counts.covered : undefined}
        hasMore={list.hasMore}
        loading={list.loadingMore}
        error={list.moreError}
        onMore={list.showMore}
        what="topics"
      />
    </>
  );
}

export function TopicCoverage() {
  const [subject, setSubject] = useState('all');
  const [search, setSearch] = useState('');
  const words = useDebounced(search.trim());
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  // The ratings' totals and the subjects come with every page; this reads the first page the list below loads.
  const summary = useQuery({
    queryKey: [...queryKeys.topicCoverage(subject, words), 'summary'],
    queryFn: () =>
      api.topicCoverage({ subject: subject === 'all' ? undefined : subject, q: words || undefined, limit: 1 }),
  });
  const subjects = summary.data?.subjects ?? [];
  const sum = summary.data?.counts;

  return (
    <div className="space-y-4">
      <Tabs<string>
        label="Subject"
        value={subject}
        onChange={(v) => {
          setSubject(v);
          setOpen(null);
        }}
        options={[
          { value: 'all', label: 'All subjects', count: subjects.reduce((n, x) => n + x.topics, 0) || undefined },
          ...subjects.map((x) => ({ value: x.subject, label: x.subject, count: x.topics })),
        ]}
      />
      {sum && (
        <p className="text-sm" aria-live="polite">
          <span className="font-medium">{sum.covered} covered</span>
          <span className="text-muted">
            {' '}
            · {sum.partial} partial · {sum.empty} empty.
          </span>{' '}
          <span className="text-muted">
            Covered means at least one key section and at least one leading case an expert confirmed.
          </span>
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-0 flex-1">
          <span className="sr-only">Find a topic</span>
          <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted" aria-hidden />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Find a topic by name"
            className="w-full rounded-control border border-border bg-surface py-2 pl-8 pr-3 text-sm"
          />
        </label>
        <Button size="sm" onClick={() => setAdding((a) => !a)} aria-expanded={adding}>
          <Plus className="size-4" aria-hidden />
          New topic
        </Button>
      </div>
      {adding && (
        <NewTopic
          subjects={subjects.map((x) => x.subject)}
          onCreated={(id) => {
            setAdding(false);
            setSearch('');
            setSubject('all');
            setOpen(id);
          }}
        />
      )}
      <CoverageList key={`${subject}|${words}`} subject={subject} words={words} open={open} setOpen={setOpen} />
    </div>
  );
}
