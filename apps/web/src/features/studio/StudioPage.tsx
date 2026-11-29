import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  CloudOff,
  Download,
  ListChecks,
  Loader2,
  RefreshCw,
  Undo2,
} from 'lucide-react';
import type { LectureSummary } from '@nyaai/shared';
import { api, queryKeys } from '@/shared/api/client';
import { useEventStream } from '@/shared/hooks/useEventStream';
import { useOnline } from '@/shared/hooks/useOnline';
import { lectureNo } from '@/shared/lib/labels';
import { cn } from '@/shared/lib/utils';
import { Button } from '@/shared/ui/button';
import { Tabs } from '@/shared/ui/tabs';
import { LoadError, Skeleton, SlowNote } from '@/shared/ui/states';
import { SlideCanvas } from './SlideCanvas';
import { CoveragePanel } from './CoveragePanel';
import { SourceDrawer } from './SourceDrawer';
import { MarkTaught } from './MarkTaught';
import { CHECKING } from './ClaimLine';
import { useSlideEditor } from './useSlideEditor';
import { DownloadDialog } from './DownloadDialog';
import { openPoints } from './slides';
import { ErrorText } from '@/shared/ui/error-text';
import { ReportDialog } from './ReportDialog';

type Panel = 'source' | 'coverage';

/**
 * Lecture Studio (LLD §12.3): outline left, the slide and its speaker notes in the centre, source and coverage right.
 * The header carries the lecture and its two actions; a quiet bar under it carries the counts that need her.
 * Keys: [ and ] previous / next slide; N and Shift+N next / previous point to verify.
 */
export function StudioPage() {
  const { id = '' } = useParams();
  const qc = useQueryClient();
  // While the lecture is still building (parts arriving) or an edited line is being checked in the background, look
  // again every few seconds; live events make it sooner, and this covers a stream that does not get through.
  const lecture = useQuery({
    queryKey: queryKeys.lecture(id),
    queryFn: () => api.lecture(id),
    refetchInterval: (q) => (q.state.data?.status === 'building' ? 4000 : false),
  });
  const building = lecture.data?.status === 'building';
  const slidesQ = useQuery({
    queryKey: queryKeys.slides(id),
    queryFn: () => api.slides(id),
    refetchInterval: (q) =>
      building || q.state.data?.slides.some((s) => [...s.lines, ...s.notes].some((l) => l.flagReason === CHECKING))
        ? 4000
        : false,
  });
  const editor = useSlideEditor(id);
  const online = useOnline();
  const slides = useMemo(() => slidesQ.data?.slides ?? [], [slidesQ.data]);
  const [current, setCurrent] = useState(0);
  const [citation, setCitation] = useState<string | null>(null);
  const [panel, setPanel] = useState<Panel>('coverage');
  const [activeLine, setActiveLine] = useState<string | null>(null);
  // Slide view by default; check view shows every source as a chip and every grey case as a pill.
  const [showChecks, setShowChecks] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [reporting, setReporting] = useState<{ slideId: string; lineKey: string; text: string } | null>(null);
  const reportsQ = useQuery({ queryKey: queryKeys.lectureReports(id), queryFn: () => api.lectureReports(id) });
  // Her latest report on each line (ADM-2).
  const reports = useMemo(
    () => new Map((reportsQ.data?.reports ?? []).map((r) => [`${r.slideId}|${r.lineKey}`, r])),
    [reportsQ.data],
  );
  const points = useMemo(() => openPoints(slides), [slides]);

  useEventStream((e) => {
    if ('lectureId' in e && e.lectureId === id && (e.type === 'build.part_ready' || e.type === 'build.done'))
      void qc.invalidateQueries({ queryKey: queryKeys.lectureAll(id) });
  });

  const go = useCallback((i: number) => {
    setCurrent(i);
    setActiveLine(null);
  }, []);

  const jump = useCallback(
    (dir: 1 | -1) => {
      if (!points.length) return;
      const here = points.findIndex((p) => p.slide === current && p.lineKey === activeLine);
      const next = points[(here + dir + points.length) % points.length] ?? points[0]!;
      setCurrent(next.slide);
      setActiveLine(next.lineKey);
      requestAnimationFrame(() =>
        document.getElementById(`line-${next.lineKey}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }),
      );
    },
    [points, current, activeLine],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLElement &&
        (e.target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName))
      )
        return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === ']') setCurrent((c) => Math.min(c + 1, slides.length - 1));
      else if (e.key === '[') setCurrent((c) => Math.max(c - 1, 0));
      else if (e.key === 'n' || e.key === 'N') jump(e.shiftKey ? -1 : 1);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [slides.length, jump]);

  const openSource = (cid: string, lineKey?: string) => {
    setCitation(cid);
    setPanel('source');
    if (lineKey) setActiveLine(lineKey);
  };

  const lec = lecture.data;
  const slide = slides[current];
  const parts = lec?.plan?.parts ?? [];

  if (lecture.isError || slidesQ.isError)
    return (
      <div className="p-8">
        <LoadError what="This lecture" onRetry={() => void Promise.all([lecture.refetch(), slidesQ.refetch()])} />
      </div>
    );
  if (!lec || !slidesQ.data) return <StudioSkeleton />;

  return (
    <div className="flex h-full flex-col">
      {downloading && <DownloadDialog lecture={lec} onClose={() => setDownloading(false)} />}
      {reporting && <ReportDialog lectureId={id} {...reporting} onClose={() => setReporting(null)} />}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b border-border bg-surface px-6 py-4">
        <div className="min-w-0">
          <p className="mb-0.5 truncate text-xs text-muted">
            {lec.course ? (
              <Link to={`/courses/${lec.course.id}`} className="hover:text-text hover:underline">
                {lec.course.name}
                {lec.course.position ? ` · ${lectureNo(lec.course.position)}` : ''}
              </Link>
            ) : (
              'One-off lecture'
            )}
            {` · ${lec.lengthMin} min · ${lec.level}`}
          </p>
          <h1 className="truncate text-xl font-semibold tracking-tight">{lec.topic}</h1>
        </div>
        <div className="flex items-center gap-2">
          <MarkTaught lecture={lec} />
          <Button variant="primary" disabled={lec.status === 'building'} onClick={() => setDownloading(true)}>
            <Download className="size-4" aria-hidden />
            Download
          </Button>
        </div>
      </header>

      {lec.mayNeedUpdate && <MayNeedUpdate lectureId={id} note={lec.mayNeedUpdate} />}
      {reportsQ.isError && (
        // Without this she would think the library team had not answered her reports yet.
        <p
          role="alert"
          className="flex shrink-0 items-center gap-3 border-b border-border px-6 py-2 text-sm text-muted"
        >
          The answers to your wrong-fact reports could not be loaded.
          <Button size="sm" variant="ghost" onClick={() => void reportsQ.refetch()}>
            Try again
          </Button>
        </p>
      )}

      <div
        className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-bg px-6 py-2 text-sm"
        aria-label="Points to check"
      >
        <button
          type="button"
          onClick={() => jump(1)}
          disabled={!lec.counts.yellow}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-full px-3 py-1',
            lec.counts.yellow ? 'bg-flag-yellow-bg text-flag-yellow hover:brightness-95' : 'text-muted',
          )}
          title="Go to the next point to verify (N)"
        >
          <AlertTriangle className="size-4" aria-hidden />
          {lec.counts.yellow ? `${lec.counts.yellow} to verify` : 'Nothing to verify'}
        </button>
        {lec.counts.grey > 0 && (
          <span
            className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-flag-grey"
            title="Lines resting on a case whose current status no law expert has confirmed yet"
          >
            <CircleHelp className="size-4" aria-hidden />
            {lec.counts.grey} on cases not yet confirmed
          </span>
        )}
        <button
          type="button"
          onClick={() => setPanel('coverage')}
          className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-flag-coverage hover:bg-flag-coverage-bg"
        >
          <ListChecks className="size-4" aria-hidden />
          Coverage
          {lec.coverageCounts && lec.coverageCounts.counted > 0
            ? ` ${lec.coverageCounts.covered} of ${lec.coverageCounts.counted}`
            : ''}
          {lec.counts.coverage > 0 && ` · ${lec.counts.coverage} ${lec.counts.coverage === 1 ? 'note' : 'notes'}`}
        </button>
        {lec.status === 'building' && (
          <span className="text-muted">Still preparing: slides appear as each part is finished.</span>
        )}
        <label className="ml-auto inline-flex cursor-pointer items-center gap-2 text-muted">
          <span>Show sources and checks</span>
          <input
            type="checkbox"
            role="switch"
            checked={showChecks}
            onChange={(e) => setShowChecks(e.target.checked)}
            className="peer sr-only"
          />
          <span
            aria-hidden
            className="relative h-5 w-9 rounded-full bg-border transition-colors after:absolute after:left-0.5 after:top-0.5 after:size-4 after:rounded-full after:bg-surface after:shadow after:transition-transform peer-checked:bg-accent peer-checked:after:translate-x-4 peer-focus-visible:outline-2 peer-focus-visible:outline-accent"
          />
        </label>
      </div>

      <div className="flex min-h-0 flex-1">
        <nav
          aria-label="Outline"
          className="hidden w-72 shrink-0 relative overflow-y-auto border-r border-border bg-surface px-3 py-4 lg:block"
        >
          {parts.map((p, pi) => (
            <section key={pi} className="mb-5">
              <h2 className="mb-1 flex items-baseline justify-between gap-2 px-2 text-xs font-semibold text-text">
                <span>
                  <span className="text-muted">{pi + 1}.</span> {p.title}
                </span>
                <span className="shrink-0 font-normal text-muted">{p.minutes} min</span>
              </h2>
              <ol>
                {slides.map((s, si) =>
                  s.partIndex !== pi ? null : (
                    <li key={s.id}>
                      <button
                        type="button"
                        onClick={() => go(si)}
                        aria-current={si === current ? 'true' : undefined}
                        className={cn(
                          'flex w-full items-start gap-2 rounded-control px-2 py-1.5 text-left text-sm leading-snug',
                          si === current ? 'bg-accent/10 text-text' : 'text-muted hover:bg-bg hover:text-text',
                        )}
                      >
                        <span className="w-5 shrink-0 text-right text-xs tabular-nums leading-5">{si + 1}</span>
                        <span className="line-clamp-2">{s.title}</span>
                        {[...s.lines, ...s.notes].some((l) => l.flag === 'yellow') && (
                          <span
                            className="ml-auto mt-1.5 size-2 shrink-0 rounded-full bg-flag-yellow"
                            aria-label="has points to verify"
                          />
                        )}
                      </button>
                    </li>
                  ),
                )}
              </ol>
            </section>
          ))}
        </nav>

        <main className="min-w-0 flex-1 relative overflow-y-auto bg-bg px-6 py-6 lg:px-10">
          {slide ? (
            <article aria-label={`Slide ${current + 1} of ${slides.length}`} className="mx-auto max-w-4xl">
              <div className="mb-3 flex items-center justify-between text-sm text-muted">
                <span className="truncate">
                  {parts[slide.partIndex]?.title && <span className="text-text">{parts[slide.partIndex]!.title}</span>}
                  <span className="ml-2">
                    Slide {current + 1} of {slides.length}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-1">
                  <span className="mr-2 inline-flex items-center gap-1 text-xs" aria-live="polite">
                    {editor.state === 'saving' && (
                      <>
                        <Loader2 className="size-3.5 animate-spin" aria-hidden /> Saving…
                      </>
                    )}
                    {editor.pending > 0 && editor.state !== 'saving' && (
                      <span className="inline-flex items-center gap-1 text-flag-yellow">
                        <CloudOff className="size-3.5" aria-hidden />
                        {editor.pending === 1 ? '1 slide' : `${editor.pending} slides`} not saved yet: saving when
                        you’re back online
                        {online && (
                          <button
                            type="button"
                            className="ml-1 text-accent underline"
                            onClick={() => void editor.retryNow()}
                          >
                            Try now
                          </button>
                        )}
                      </span>
                    )}
                    {editor.state === 'saved' && editor.pending === 0 && 'All changes saved'}
                    {editor.state === 'error' && (
                      <span className="inline-flex items-center gap-1 text-danger" title={editor.error ?? undefined}>
                        <CloudOff className="size-3.5" aria-hidden /> {editor.error}
                      </span>
                    )}
                  </span>
                  {slide.version > 1 && lec.status !== 'building' && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => void editor.undo(slide)}
                      title="Undo the last change to this slide"
                    >
                      <Undo2 className="size-4" aria-hidden />
                      Undo
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={current === 0}
                    onClick={() => go(current - 1)}
                    aria-label="Previous slide ([)"
                  >
                    <ChevronLeft className="size-4" aria-hidden />
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={current >= slides.length - 1}
                    onClick={() => go(current + 1)}
                    aria-label="Next slide (])"
                  >
                    <ChevronRight className="size-4" aria-hidden />
                  </Button>
                </span>
              </div>
              <SlideCanvas
                key={slide.id}
                slide={slide}
                activeLine={activeLine}
                showChecks={showChecks}
                onOpenSource={openSource}
                editor={lec.status === 'building' ? undefined : editor}
                reports={reports}
                onReport={
                  lec.status === 'building'
                    ? undefined
                    : (lineKey, text) => setReporting({ slideId: slide.id, lineKey, text })
                }
              />
            </article>
          ) : (
            <p className="text-muted">
              {lec.status === 'building'
                ? 'Slides appear here as each part is finished.'
                : 'This lecture has no slides.'}
            </p>
          )}
        </main>

        <aside className="hidden w-80 shrink-0 flex-col xl:w-96 border-l border-border bg-surface md:flex">
          <Tabs<Panel>
            label="Side panel"
            value={panel}
            onChange={setPanel}
            className="px-3 pt-2"
            options={[
              { value: 'source', label: 'Source' },
              { value: 'coverage', label: 'Coverage', count: lec.counts.coverage || undefined },
            ]}
          />
          <div className="min-h-0 flex-1 relative overflow-y-auto p-5">
            {panel === 'source' ? (
              citation ? (
                <SourceDrawer citationId={citation} onClose={() => setCitation(null)} />
              ) : (
                <p className="text-sm text-muted">
                  Click a small number on the slide to see the exact words it rests on, and the checks they passed.
                </p>
              )
            ) : (
              <CoveragePanel
                lectureId={id}
                onAdded={(slideId, lineKey) => {
                  const i = slides.findIndex((x) => x.id === slideId);
                  if (i >= 0) go(i);
                  setActiveLine(lineKey);
                  requestAnimationFrame(() =>
                    document.getElementById(`line-${lineKey}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }),
                  );
                }}
              />
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}

/** The Studio's own layout while the lecture opens: outline, slide, side panel. */
function StudioSkeleton() {
  return (
    <div role="status" aria-label="Opening the lecture" className="flex h-full flex-col">
      <div className="flex items-center gap-3 border-b border-border px-6 py-3">
        <Skeleton className="h-5 w-64" />
        <Skeleton className="ml-auto h-8 w-28" />
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="hidden w-64 shrink-0 space-y-3 border-r border-border p-4 lg:block">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-4 w-full" />
          ))}
        </div>
        <div className="flex-1 space-y-4 p-8">
          <Skeleton className="aspect-video w-full max-w-4xl" />
          <SlowNote />
        </div>
        <div className="hidden w-80 shrink-0 space-y-3 border-l border-border p-4 xl:block">
          <Skeleton className="h-4 w-1/2" />
          <Skeleton className="h-24 w-full" />
        </div>
      </div>
    </div>
  );
}

/**
 * HLD F8.6: an earlier taught lecture of the course changed after this one was prepared, so its recap, terms or cases
 * may be out of step. She looks, then either edits (or prepares again) or says it is still right.
 */
function MayNeedUpdate({ lectureId, note }: { lectureId: string; note: NonNullable<LectureSummary['mayNeedUpdate']> }) {
  const qc = useQueryClient();
  const clear = useMutation({
    mutationFn: () => api.stillRight(lectureId),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.lecture(lectureId) }),
  });
  return (
    <div
      role="status"
      className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-border bg-flag-yellow-bg px-6 py-2 text-sm"
    >
      <RefreshCw className="size-4 shrink-0 text-flag-yellow" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="font-medium">May need update: </span>
        {note.from.map((f, i) => (
          <span key={f.lectureId}>
            {i > 0 && ', '}
            <Link to={`/lectures/${f.lectureId}`} className="underline hover:text-text">
              {f.label}
            </Link>
          </span>
        ))}{' '}
        {note.from.length === 1 ? 'was' : 'were'} changed after this lecture was prepared. Its recap, terms or cases may
        no longer match.
      </span>
      <Button size="sm" variant="ghost" disabled={clear.isPending} onClick={() => clear.mutate()}>
        It’s still right
      </Button>
      <ErrorText error={clear.error} fallback="Not saved. Try again." className="basis-full" />
    </div>
  );
}
