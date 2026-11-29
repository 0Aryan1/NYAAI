/**
 * The library team's home (LIB-1 "one queue"): what is waiting on each desk, the most urgent first, each a link to the
 * desk. An old link to a judgment (`/library?judgment=…`, from before the judgments moved) goes to the judgments desk.
 */
import { Link, Navigate, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Check, ChevronRight, Library } from 'lucide-react';
import { api, queryKeys } from '@/shared/api/client';
import { cn } from '@/shared/lib/utils';
import { PageHeader } from '@/shared/ui/page';
import { ListSkeleton, LoadError } from '@/shared/ui/states';
import { homeCards } from './library-home';

export function LibraryHomePage() {
  const [params] = useSearchParams();
  const overview = useQuery({ queryKey: queryKeys.libraryOverview, queryFn: api.libraryOverview });
  const judgment = params.get('judgment');
  if (judgment) return <Navigate to={`/library/judgments?judgment=${encodeURIComponent(judgment)}`} replace />;

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        icon={Library}
        title="Library"
        description="What is waiting for the library team. Lectures and research rely on what is checked here: the most urgent desks come first."
      />
      <div className="mt-6">
        {overview.isLoading && <ListSkeleton rows={5} label="Counting what is waiting" />}
        {overview.isError && <LoadError what="The library's to-do list" onRetry={() => void overview.refetch()} />}
        {overview.isSuccess && (
          <ul className="space-y-2">
            {homeCards(overview.data).map((c) => (
              <li key={c.title}>
                <Link
                  to={c.to}
                  className={cn(
                    'flex items-center gap-4 rounded-card border bg-surface px-5 py-4 hover:border-accent',
                    c.urgent ? 'border-flag-yellow' : 'border-border',
                  )}
                >
                  <span
                    className={cn(
                      'grid size-10 shrink-0 place-items-center rounded-full text-sm font-semibold',
                      c.count === 0
                        ? 'bg-success/15 text-success'
                        : c.urgent
                          ? 'bg-flag-yellow-bg text-flag-yellow'
                          : 'bg-bg text-text',
                    )}
                  >
                    {c.count === 0 ? <Check className="size-4" aria-label="nothing waiting" /> : c.count}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2 font-medium">
                      {c.title}
                      {c.urgent && <AlertTriangle className="size-4 text-flag-yellow" aria-label="needs attention" />}
                    </span>
                    <span className="mt-0.5 block text-sm text-muted">{c.line}</span>
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
