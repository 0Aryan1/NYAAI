/**
 * Find a judgment in the library by words in its name, on the server (the library is too large to send whole): used
 * to choose the judgment an upload replaces, and a case to link to a topic. Removed judgments are never offered.
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import type { ReviewJudgmentItem } from '@nyaai/shared';
import { api, queryKeys } from '@/shared/api/client';
import { useDebounced } from '@/shared/hooks/useDebounced';
import { Button } from '@/shared/ui/button';

/** How many matches a picker shows: enough to choose from; more words narrow it. */
const PICKER_LIMIT = 8;

export function JudgmentPicker({
  label,
  action,
  onPick,
  exclude,
  busy = false,
}: {
  label: string;
  /** The button on each match ("Add as a leading case", "It replaces this one"). */
  action: string;
  onPick: (j: ReviewJudgmentItem) => void;
  /** Judgments not to offer (already linked). */
  exclude?: Set<string>;
  busy?: boolean;
}) {
  const [q, setQ] = useState('');
  const words = useDebounced(q.trim());
  const found = useQuery({
    queryKey: queryKeys.judgmentSearch(words),
    queryFn: () => api.reviewJudgments({ tab: 'all', q: words, limit: PICKER_LIMIT }),
    enabled: words.length >= 2,
  });
  const matches = (found.data?.judgments ?? []).filter((j) => !exclude?.has(j.id));
  return (
    <div className="space-y-2">
      <label className="relative block text-sm">
        <span className="sr-only">{label}</span>
        <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted" aria-hidden />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={label}
          className="w-full rounded-control border border-border bg-bg py-2 pl-8 pr-3 text-sm"
        />
      </label>
      {matches.length > 0 && (
        <ul className="divide-y divide-border rounded-control border border-border bg-surface">
          {matches.map((j) => (
            <li key={j.id} className="flex items-center gap-2 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1">
                {j.title}
                {j.decidedOn && <span className="text-muted"> · {j.decidedOn.slice(0, 4)}</span>}
              </span>
              <Button size="sm" type="button" disabled={busy} onClick={() => onPick(j)}>
                {action}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {words.length >= 2 && found.isSuccess && matches.length === 0 && (
        <p className="text-xs text-muted">No judgment in the library matches “{words}”.</p>
      )}
      {found.isSuccess && (found.data.counts.all ?? 0) > PICKER_LIMIT && found.data.nextCursor && (
        <p className="text-xs text-muted">More judgments match: add words to narrow the list.</p>
      )}
    </div>
  );
}
