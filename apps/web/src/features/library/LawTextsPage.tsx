/**
 * Library editor: law texts, the Acts and the Constitution (LIB-1 "new and live-lookup sources"). For each one she
 * sees the sections held and any missing, approves a text a gap lookup loaded by itself, marks an official one as
 * sampled, reads it again from its stored original after a fix, finishes one that stopped loading, removes a wrong one,
 * and adds an Act from India Code or a link.
 */
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import { AlertTriangle, Check, ExternalLink, FilePlus, RefreshCw, Search, ShieldCheck, Undo2 } from 'lucide-react';
import type { LawText } from '@nyaai/shared';
import { api, queryKeys } from '@/shared/api/client';
import { formatDate } from '@/shared/lib/format';
import { cn } from '@/shared/lib/utils';
import { Button } from '@/shared/ui/button';
import { ErrorText } from '@/shared/ui/error-text';
import { Pill } from '@/shared/ui/pill';
import { LoadError, Skeleton, SlowNote } from '@/shared/ui/states';
import { Tabs } from '@/shared/ui/tabs';
import { AddLawText } from './AddLawText';
import { FinishAgain } from './FinishAgain';
import { RemoveSource } from './RemoveSource';
import { usePagedList } from '@/shared/hooks/usePagedList';
import { useDebounced } from '@/shared/hooks/useDebounced';
import { ShowMore } from '@/shared/ui/show-more';
import type { LawTextList } from '@nyaai/shared';

const lawTextsOf = (p: LawTextList) => p.lawTexts;
import { checkQuestion, lawOriginLabel, lawStillToDo, lawTodo, missingText, type LawFilter } from './law-texts';

/** How long "Load again" is followed before the page stops waiting (a reload takes seconds). */
const RELOAD_WATCH_MS = 3 * 60_000;

function Sections({ text }: { text: LawText }) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  let chapter: string | null = null;
  return (
    <section aria-label="Sections">
      <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-muted">
        {text.sectionList.length} {text.type === 'constitution' ? 'Articles' : 'sections'}
      </h3>
      <ol className="space-y-1.5">
        {text.sectionList.map((s) => {
          const heading = s.chapter && s.chapter !== chapter ? s.chapter : null;
          chapter = s.chapter;
          const isOpen = open.has(s.chunkId);
          return (
            <li key={s.chunkId}>
              {heading && <p className="mb-1.5 mt-4 text-xs font-semibold text-muted">{heading}</p>}
              <div className="rounded-card border border-border bg-surface">
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() =>
                    setOpen((o) => {
                      const n = new Set(o);
                      if (n.has(s.chunkId)) n.delete(s.chunkId);
                      else n.add(s.chunkId);
                      return n;
                    })
                  }
                  className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm"
                >
                  <span className="min-w-0 flex-1">{s.title}</span>
                  {s.repealed && <Pill tone="grey">Repealed</Pill>}
                </button>
                {isOpen && (
                  <p className="whitespace-pre-line border-t border-border px-4 py-3 font-serif text-[0.95rem] leading-relaxed">
                    {s.text}
                  </p>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

export function LawTextsPage() {
  const qc = useQueryClient();
  // Opened from a gap card: that text, whatever its state.
  const [params] = useSearchParams();
  const [selected, setSelected] = useState<string | null>(params.get('source'));
  const [filter, setFilter] = useState<LawFilter>('todo');
  const [q, setQ] = useState('');
  // "Load again" in progress: the time it was asked and the load time before it, to know when the new one landed.
  const [reloading, setReloading] = useState<{ since: number; before: string | null } | null>(null);
  const [adding, setAdding] = useState(false);
  const words = useDebounced(q.trim());
  // The server pages, filters and counts the list (tabs and words); the screen shows what has loaded.
  const list = usePagedList({
    queryKey: queryKeys.lawTexts(filter, words),
    fetchPage: (cursor) => api.lawTexts({ tab: filter, q: words, cursor }),
    itemsOf: lawTextsOf,
  });
  const shown = list.items;
  const current = selected ?? shown[0]?.id ?? null;
  // Hold on to the text on screen: approving it moves it to Done, and the screen must not jump to another one.
  useEffect(() => {
    if (!selected && current) setSelected(current);
  }, [selected, current]);
  const detail = useQuery({
    queryKey: queryKeys.lawText(current ?? ''),
    queryFn: () => api.lawText(current!),
    enabled: !!current && !adding,
    // While it loads (a new text, a reload, a finish), the page follows it by itself.
    refetchInterval: (query) => (reloading || query.state.data?.status === 'processing' ? 3000 : false),
  });
  const t = detail.data;
  // A text opened from a link is shown in whichever tab holds it, from its own state (once: then the tab is hers).
  const [placed, setPlaced] = useState(false);
  useEffect(() => {
    if (placed || !t || t.id !== params.get('source')) return;
    setFilter(t.status === 'retired' ? 'removed' : lawTodo(t) ? 'todo' : 'done');
    setPlaced(true);
  }, [t, params, placed]);
  // When a text finishes loading, the list learns its sections and status.
  const [lastStatus, setLastStatus] = useState<string | null>(null);
  useEffect(() => {
    if (!t) return;
    if (lastStatus === 'processing' && t.status !== 'processing')
      void qc.invalidateQueries({ queryKey: queryKeys.lawTextsAll });
    setLastStatus(t.status);
  }, [t, lastStatus, qc]);
  useEffect(() => {
    if (!reloading || !t) return;
    const landed = t.status !== 'processing' && t.fetchedAt !== reloading.before;
    if (landed || Date.now() - reloading.since > RELOAD_WATCH_MS) {
      setReloading(null);
      void qc.invalidateQueries({ queryKey: queryKeys.lawTextsAll });
    }
  }, [reloading, t, qc]);

  const refresh = () => void qc.invalidateQueries({ queryKey: queryKeys.lawTextsAll });
  const approve = useMutation({ mutationFn: api.approveLawText, onSuccess: refresh });
  const sampled = useMutation({ mutationFn: api.lawTextChecked, onSuccess: refresh });
  const restore = useMutation({ mutationFn: api.restoreSource, onSuccess: refresh });
  const reload = useMutation({
    mutationFn: api.reloadLawText,
    onMutate: () => setReloading({ since: Date.now(), before: t?.fetchedAt ?? null }),
    onError: () => setReloading(null),
  });
  const select = (id: string | null) => {
    for (const m of [approve, sampled, restore, reload]) m.reset();
    setReloading(null);
    setAdding(false);
    setLastStatus(null);
    setSelected(id);
  };
  const counts = list.first?.counts;
  const question = t ? checkQuestion(t) : null;

  return (
    <div className="flex h-full">
      <nav aria-label="Law texts" className="flex w-80 shrink-0 flex-col border-r border-border bg-surface">
        <div className="space-y-3 border-b border-border p-4">
          <div className="flex items-center justify-between">
            <h1 className="text-lg font-semibold tracking-tight">Law texts</h1>
            <Button size="sm" onClick={() => setAdding(true)} aria-pressed={adding}>
              <FilePlus className="size-4" aria-hidden />
              Add
            </Button>
          </div>
          <label className="relative block">
            <span className="sr-only">Find a law text</span>
            <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted" aria-hidden />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Find by name"
              className="w-full rounded-control border border-border bg-bg py-2 pl-8 pr-3 text-sm"
            />
          </label>
        </div>
        <Tabs<LawFilter>
          label="Show"
          value={filter}
          onChange={(f) => {
            setFilter(f);
            select(null);
          }}
          className="px-2"
          options={[
            { value: 'todo', label: 'To check', count: counts?.todo },
            { value: 'done', label: 'Done', count: counts?.done },
            { value: 'removed', label: 'Removed', count: counts?.removed },
          ]}
        />
        <ul className="relative min-h-0 flex-1 overflow-y-auto p-2">
          {list.isLoading &&
            Array.from({ length: 6 }, (_, i) => (
              <li key={i} aria-hidden className="px-3 py-2.5">
                <Skeleton className="h-4 w-5/6" />
                <Skeleton className="mt-2 h-3 w-1/2" />
              </li>
            ))}
          {list.isError && (
            <li>
              <LoadError what="The law texts" onRetry={() => void list.refetch()} className="m-1" />
            </li>
          )}
          {list.isSuccess && shown.length === 0 && (
            <li className="p-3 text-sm text-muted">
              {filter === 'todo' ? 'Nothing left to check.' : filter === 'removed' ? 'Nothing removed.' : 'None here.'}
            </li>
          )}
          {shown.map((x) => (
            <li key={x.id}>
              <button
                type="button"
                onClick={() => select(x.id)}
                aria-current={x.id === current && !adding ? 'true' : undefined}
                className={cn(
                  'w-full rounded-control px-3 py-2.5 text-left',
                  x.id === current && !adding ? 'bg-accent/10' : 'hover:bg-bg',
                )}
              >
                <span className="line-clamp-2 text-sm font-medium leading-snug">{x.title}</span>
                <span className="mt-1 block text-xs text-muted">
                  {x.sections} {x.type === 'constitution' ? 'Articles' : 'sections'} · {lawOriginLabel(x)}
                </span>
                <span className="mt-1 block text-xs">
                  {x.status === 'retired' ? (
                    <span className="text-muted">Removed</span>
                  ) : lawTodo(x) ? (
                    <span className="text-flag-yellow">Still to do: {lawStillToDo(x).join(' · ')}</span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-success">
                      <Check className="size-3" aria-hidden />
                      Checked
                    </span>
                  )}
                </span>
              </button>
            </li>
          ))}
          <li>
            <ShowMore
              shown={shown.length}
              total={counts?.[filter]}
              hasMore={list.hasMore}
              loading={list.loadingMore}
              error={list.moreError}
              onMore={list.showMore}
              what="law texts"
            />
          </li>
        </ul>
      </nav>

      <main className="relative min-w-0 flex-1 overflow-y-auto bg-bg px-6 py-8 lg:px-10">
        {adding ? (
          <AddLawText onAdded={(id) => select(id)} />
        ) : !t ? (
          detail.isLoading ? (
            <div role="status" aria-label="Opening the law text" className="mx-auto max-w-3xl space-y-4">
              <Skeleton className="h-8 w-3/4" />
              <Skeleton className="h-4 w-1/2" />
              <Skeleton className="h-40 w-full" />
              <SlowNote />
            </div>
          ) : detail.isError ? (
            <LoadError what="This law text" onRetry={() => void detail.refetch()} className="mx-auto max-w-3xl" />
          ) : (
            <p className="text-muted">
              {counts?.all === 0 && counts.removed === 0 && !words
                ? 'No law texts in the library yet.'
                : 'Choose a law text.'}
            </p>
          )
        ) : (
          <article className="mx-auto max-w-3xl space-y-6">
            <header>
              <h2 className="text-2xl font-semibold leading-tight tracking-tight">{t.title}</h2>
              <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
                <span>
                  {t.sections} {t.type === 'constitution' ? 'Articles' : 'sections'} · from{' '}
                  <span className="text-text">{lawOriginLabel(t)}</span>
                  {t.fetchedAt && `, loaded ${formatDate(t.fetchedAt)}`}
                </span>
                {t.url && (
                  <a
                    href={t.url}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="inline-flex items-center gap-1 text-accent hover:underline"
                  >
                    Open the original <ExternalLink className="size-3" aria-hidden />
                  </a>
                )}
              </p>
            </header>

            <ErrorText
              error={approve.error ?? sampled.error ?? restore.error ?? reload.error}
              fallback="That was not saved. Try again."
            />

            {t.status === 'retired' && (
              <section className="rounded-card border border-border bg-surface p-5">
                <h3 className="font-semibold">Removed from the library</h3>
                <p className="mt-1 text-sm text-muted">
                  {t.note ? `Why: ${t.note}. ` : ''}Teachers do not find it. Putting it back makes it “not yet reviewed”
                  until you approve it again.
                </p>
                <Button className="mt-4" disabled={restore.isPending} onClick={() => restore.mutate(t.id)}>
                  <Undo2 className="size-4" aria-hidden />
                  Put it back
                </Button>
              </section>
            )}

            {t.status === 'processing' &&
              (reloading || t.sectionList.length === 0 ? (
                <p role="status" className="rounded-control bg-flag-grey-bg px-3 py-2 text-sm">
                  {reloading
                    ? 'Reading it again from the stored original…'
                    : 'Loading it now: reading the official copy and its sections. This takes a minute or two.'}
                </p>
              ) : (
                <FinishAgain id={t.id} what="law text" />
              ))}

            {t.missingSections.length > 0 && t.status !== 'retired' && (
              <section
                aria-labelledby="missing"
                className="rounded-card border border-flag-yellow bg-flag-yellow-bg p-5"
              >
                <h3 id="missing" className="flex items-center gap-2 font-semibold">
                  <AlertTriangle className="size-4" aria-hidden />
                  {missingText(t.missingSections)}
                </h3>
                <p className="mt-1 max-w-prose text-sm">
                  The library holds the sections before and after these, but not these. Open the original and look for
                  them. If they are there, the reader missed them: report it, and load the text again once the reader is
                  fixed. If the original leaves them out (some copies print a section only in a footnote), the library
                  needs another copy.
                </p>
              </section>
            )}

            {question && t.status !== 'retired' && (
              <section aria-labelledby="check" className="rounded-card border border-border bg-surface p-5">
                <h3 id="check" className="font-semibold">
                  {question.title}
                </h3>
                <p className="mt-1 max-w-prose text-sm text-muted">{question.body}</p>
                {question.action === 'approve' ? (
                  <Button
                    variant="primary"
                    className="mt-4"
                    disabled={approve.isPending}
                    onClick={() => approve.mutate(t.id)}
                  >
                    <ShieldCheck className="size-4" aria-hidden />
                    Approve this text
                  </Button>
                ) : (
                  <Button
                    variant="primary"
                    className="mt-4"
                    disabled={sampled.isPending}
                    onClick={() => sampled.mutate(t.id)}
                  >
                    <Check className="size-4" aria-hidden />I have checked a sample: it matches
                  </Button>
                )}
              </section>
            )}

            {!question && t.status === 'live' && (
              <Pill tone="success" icon={<Check className="size-3" aria-hidden />}>
                Checked: lectures and research rely on it fully
              </Pill>
            )}

            {t.status !== 'retired' && (
              <div className="flex flex-wrap items-start gap-2">
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!!reloading || t.status === 'processing'}
                  onClick={() => reload.mutate(t.id)}
                  title="Read the stored original again, after a reader fix. Nothing is downloaded."
                >
                  <RefreshCw className={cn('size-4', reloading && 'animate-spin')} aria-hidden />
                  {reloading ? 'Reading it again…' : 'Load again'}
                </Button>
                <RemoveSource id={t.id} what="law text" onDone={refresh} />
              </div>
            )}

            <Sections text={t} />
          </article>
        )}
      </main>
    </div>
  );
}
