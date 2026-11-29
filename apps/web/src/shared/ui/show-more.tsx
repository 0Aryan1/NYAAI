/** The end of a paged list: "Show more" while there is more, and how much of the list is on screen. */
import { Loader2 } from 'lucide-react';
import { cn } from '@/shared/lib/utils';
import { Button } from './button';
import { ErrorText } from './error-text';

/**
 * `shown` rows are on screen; `total`, when the server counted them, is how many the list has. While there is more,
 * a button loads the next page; a screen reader hears how many are shown now (the live line), not a page number.
 */
export function ShowMore({
  shown,
  total,
  hasMore,
  loading,
  error,
  onMore,
  what = 'items',
  className,
}: {
  shown: number;
  total?: number;
  hasMore: boolean;
  loading: boolean;
  error?: unknown;
  onMore: () => void;
  /** What the rows are, in the plural ("judgments"), for the count line. */
  what?: string;
  className?: string;
}) {
  if (!hasMore && !error) return null;
  return (
    <div className={cn('flex flex-col items-center gap-2 py-3 text-sm', className)}>
      <p aria-live="polite" className="text-muted">
        {total !== undefined ? `Showing ${shown} of ${total} ${what}` : `Showing ${shown} ${what}`}
      </p>
      {hasMore && (
        <Button size="sm" onClick={onMore} disabled={loading}>
          {loading && <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />}
          {loading ? 'Loading…' : 'Show more'}
        </Button>
      )}
      <ErrorText error={error} fallback="More could not be loaded. Try again." />
    </div>
  );
}
