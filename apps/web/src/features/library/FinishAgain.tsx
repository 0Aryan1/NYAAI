/** A source left "still loading": what it means, and "Finish again" (both library desks). */
import { useMutation } from '@tanstack/react-query';
import { Loader2, RotateCw } from 'lucide-react';
import { api } from '@/shared/api/client';
import { Button } from '@/shared/ui/button';
import { ErrorText } from '@/shared/ui/error-text';

/**
 * Loading reads a source, labels it and makes it searchable. If that stopped half-way (the worker was down, or a
 * lookup ran out of time), the source waits in "processing" and teachers do not find it. "Finish again" runs the last
 * steps once more; the page refreshes by itself while it is still loading.
 */
export function FinishAgain({ id, what }: { id: string; what: string }) {
  const finish = useMutation({ mutationFn: api.finishSource });
  return (
    <section role="status" className="rounded-card border border-border bg-flag-grey-bg p-5 text-sm">
      <p className="flex items-center gap-2 font-medium">
        <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
        This {what} is still loading. Teachers do not find it yet.
      </p>
      <p className="mt-1 max-w-prose text-muted">
        Loading usually takes a minute. If it has said this for longer, it stopped half-way: finish it again.
      </p>
      {finish.isSuccess ? (
        <p className="mt-3">Finishing it now. This page updates by itself.</p>
      ) : (
        <Button size="sm" className="mt-3" disabled={finish.isPending} onClick={() => finish.mutate(id)}>
          <RotateCw className="size-4" aria-hidden />
          Finish again
        </Button>
      )}
      <ErrorText error={finish.error} fallback="It could not be started. Try again." />
    </section>
  );
}
