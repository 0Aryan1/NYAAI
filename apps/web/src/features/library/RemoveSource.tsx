/** "Remove from the library", asked in place with a reason: used on the law texts and judgments desks. */
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { api } from '@/shared/api/client';
import { Button } from '@/shared/ui/button';
import { ConfirmInline } from '@/shared/ui/confirm-inline';
import { ErrorText } from '@/shared/ui/error-text';

/**
 * A wrong source leaves the library: it stops being found in search, topics and research at once, while lectures
 * already built keep the words they cite. It can be put back from the "Removed" tab.
 */
export function RemoveSource({ id, what, onDone }: { id: string; what: string; onDone: () => void }) {
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const remove = useMutation({
    mutationFn: api.retireSource,
    onSuccess: () => {
      setAsking(false);
      setReason('');
      onDone();
    },
  });
  if (!asking)
    return (
      <Button size="sm" variant="ghost" onClick={() => setAsking(true)}>
        <Trash2 className="size-4" aria-hidden />
        Remove from the library
      </Button>
    );
  return (
    <ConfirmInline
      stacked
      tone="danger"
      question={`Remove this ${what}? Teachers will no longer find it. You can put it back later.`}
      yes="Yes, remove it"
      busy={remove.isPending}
      onYes={() => {
        if (reason.trim().length >= 3) remove.mutate({ id, reason: reason.trim() });
        else setTried(true);
      }}
      onCancel={() => {
        setAsking(false);
        remove.reset();
      }}
    >
      <label className="block text-sm">
        <span className="mb-1 block font-medium">Why? (kept with it)</span>
        <input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="For example: wrong Act, an older edition, a damaged copy"
          maxLength={500}
          className="w-full rounded-control border border-border bg-surface px-3 py-2 text-sm"
        />
      </label>
      {tried && reason.trim().length < 3 && (
        <p role="alert" className="text-sm text-danger">
          Write a few words, so the next editor knows why.
        </p>
      )}
      <ErrorText error={remove.error} fallback="It was not removed. Try again." />
    </ConfirmInline>
  );
}
