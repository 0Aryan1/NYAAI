/**
 * Add a law text to the library: find a central Act on India Code by its name and load it, or paste a link to an
 * official copy (India Code, the e-Gazette, another official site). A text she chose goes live when it has loaded.
 */
import { useState, type FormEvent } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ExternalLink, Search } from 'lucide-react';
import type { CreateSourceRequest, IndiaCodeCandidate } from '@nyaai/shared';
import { api, queryKeys } from '@/shared/api/client';
import { Button } from '@/shared/ui/button';
import { ErrorText } from '@/shared/ui/error-text';
import { Pill } from '@/shared/ui/pill';
import { ListSkeleton, LoadError } from '@/shared/ui/states';
import { Tabs } from '@/shared/ui/tabs';

type Mode = 'find' | 'link';

const field = 'w-full rounded-control border border-border bg-surface px-3 py-2 text-sm';

function FindOnIndiaCode({ onAdded }: { onAdded: (sourceId: string) => void }) {
  const [name, setName] = useState('');
  const [asked, setAsked] = useState('');
  const results = useQuery({
    queryKey: queryKeys.indiaCode(asked),
    queryFn: () => api.indiaCode(asked),
    enabled: asked.length >= 3,
    staleTime: 5 * 60_000,
  });
  const add = useMutation({
    mutationFn: (c: IndiaCodeCandidate) => api.addFromIndiaCode({ itemId: c.itemId, title: c.title, year: c.year }),
    onSuccess: (r) => onAdded(r.sourceId),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    add.reset();
    setAsked(name.trim());
  };
  return (
    <div className="space-y-4">
      <form onSubmit={submit} className="flex gap-2">
        <label className="min-w-0 flex-1">
          <span className="sr-only">Name of the Act</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="For example: Hindu Succession Act"
            className={field}
          />
        </label>
        <Button type="submit" disabled={name.trim().length < 3}>
          <Search className="size-4" aria-hidden />
          Find
        </Button>
      </form>
      <p className="text-xs text-muted">Central Acts only. Only the name you type is sent to India Code.</p>
      <ErrorText error={add.error} fallback="It could not be loaded. Try again." />
      {results.isLoading && <ListSkeleton rows={3} label="Asking India Code" />}
      {results.isError && <LoadError what="India Code's answer" onRetry={() => void results.refetch()} />}
      {results.isSuccess && results.data.candidates.length === 0 && (
        <p className="text-sm text-muted">
          India Code has no central Act with “{asked}” in its title. Try fewer words, or paste a link instead.
        </p>
      )}
      {results.isSuccess && results.data.candidates.length > 0 && (
        <ul className="divide-y divide-border rounded-card border border-border bg-surface">
          {results.data.candidates.map((c) => (
            <li key={c.itemId} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium">{c.title}</span>
                <span className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted">
                  {c.actNumber && <span>Act {c.actNumber}</span>}
                  {c.repealed && <Pill tone="grey">Repealed</Pill>}
                  <a
                    href={c.pageUrl}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="inline-flex items-center gap-1 text-accent hover:underline"
                  >
                    See it on India Code <ExternalLink className="size-3" aria-hidden />
                  </a>
                </span>
              </span>
              {c.held ? (
                <Button size="sm" variant="ghost" onClick={() => onAdded(c.held!.id)}>
                  In the library: open it
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant={c.repealed ? 'secondary' : 'primary'}
                  disabled={add.isPending}
                  onClick={() => add.mutate(c)}
                  title={c.repealed ? 'A repealed Act: load it only for teaching its history.' : undefined}
                >
                  Load it
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const EMPTY: CreateSourceRequest = { url: '', type: 'act', origin: 'india_code', title: '', actName: '' };

function PasteLink({ onAdded }: { onAdded: (sourceId: string) => void }) {
  const [form, setForm] = useState<CreateSourceRequest>(EMPTY);
  const [year, setYear] = useState('');
  const add = useMutation({ mutationFn: api.createSource, onSuccess: (r) => onAdded(r.sourceId) });
  const set = <K extends keyof CreateSourceRequest>(k: K, v: CreateSourceRequest[K]) =>
    setForm((f) => ({ ...f, [k]: v }));
  const ready =
    /^https:\/\/\S+$/.test(form.url.trim()) && form.title.trim().length >= 3 && form.actName.trim().length >= 3;
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready) return;
        add.mutate({
          ...form,
          url: form.url.trim(),
          title: form.title.trim(),
          actName: form.actName.trim(),
          ...(/^\d{4}$/.test(year) ? { actYear: Number(year) } : {}),
        });
      }}
    >
      <label className="block text-sm">
        <span className="mb-1 block font-medium">Link to the official copy (PDF)</span>
        <input
          value={form.url}
          onChange={(e) => set('url', e.target.value)}
          placeholder="https://…"
          className={field}
        />
      </label>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block text-sm">
          <span className="mb-1 block font-medium">It is</span>
          <select
            value={form.type}
            onChange={(e) => set('type', e.target.value as CreateSourceRequest['type'])}
            className={field}
          >
            <option value="act">An Act</option>
            <option value="constitution">The Constitution</option>
          </select>
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">From</span>
          <select
            value={form.origin}
            onChange={(e) => set('origin', e.target.value as CreateSourceRequest['origin'])}
            className={field}
          >
            <option value="india_code">India Code</option>
            <option value="egazette">The e-Gazette</option>
            <option value="admin">Another official website</option>
          </select>
        </label>
      </div>
      <label className="block text-sm">
        <span className="mb-1 block font-medium">Full title, as printed</span>
        <input
          value={form.title}
          onChange={(e) => set('title', e.target.value)}
          placeholder="The Hindu Succession Act, 1956"
          className={field}
        />
      </label>
      <div className="grid gap-4 sm:grid-cols-[1fr_8rem]">
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Short name teachers use</span>
          <input
            value={form.actName}
            onChange={(e) => set('actName', e.target.value)}
            placeholder="Hindu Succession Act"
            className={field}
          />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Year (optional)</span>
          <input
            value={year}
            onChange={(e) => setYear(e.target.value.replace(/\D/g, '').slice(0, 4))}
            inputMode="numeric"
            placeholder="1956"
            className={field}
          />
        </label>
      </div>
      <ErrorText error={add.error} fallback="It could not be loaded. Check the link and try again." />
      <Button type="submit" variant="primary" disabled={!ready || add.isPending}>
        Load it
      </Button>
    </form>
  );
}

export function AddLawText({ onAdded }: { onAdded: (sourceId: string) => void }) {
  const [mode, setMode] = useState<Mode>('find');
  return (
    <section aria-labelledby="add-law" className="mx-auto max-w-3xl space-y-5">
      <header>
        <h2 id="add-law" className="text-2xl font-semibold tracking-tight">
          Add a law text
        </h2>
        <p className="mt-1 max-w-prose text-sm text-muted">
          Load an Act the library does not hold yet. It goes live when it has loaded, because you chose it; check its
          sections for anything missing.
        </p>
      </header>
      <Tabs<Mode>
        label="How"
        value={mode}
        onChange={setMode}
        options={[
          { value: 'find', label: 'Find on India Code' },
          { value: 'link', label: 'Paste a link' },
        ]}
      />
      {mode === 'find' ? <FindOnIndiaCode onAdded={onAdded} /> : <PasteLink onAdded={onAdded} />}
    </section>
  );
}
